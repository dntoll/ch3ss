// REQ: coach_feedback, coach_hint - the server-side teacher. Prompts are built here
// from session data only: full move history, engine analysis for the
// current and recent positions (Stockfish score plus best line, Maia move
// probabilities), position facts (hanging and unprotected pieces, pins,
// threats, overloads), what the best move attacks and protects, and the
// player's level, color, and opponent. The client never contributes prompt
// text. Answers come from the provider interface (flagged fake until a key
// exists), are cached per position + history + level, and every request and
// answer is logged to file (never the key).
//
// Prompt conventions (all intentional, covered by tests/coach.test.js):
// - evaluations are always from White's perspective, in Swedish words
//   ("vit vinner stort"), never "the mover";
// - the side to move always comes from the FEN, never from `turn`;
// - every move is Swedish SAN with piece name and squares
//   ("Dh7 (dam d3→h7)"), never LAN ("d3h7");
// - internal labels never leak: levels become difficulty words, opponents
//   become plain text ("klassisk dator"), and the player's approximate
//   rating is stated outright.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createProvider } = require("./llm.js");

// REQ: coach_prompt_safety - model answers are untrusted until sanitized:
// strict character rules keep plain Swedish prose and drop markup,
// control characters and code fences that could smuggle instructions or
// UI payloads back. The view renders the sanitized text only.
const MAX_ANSWER_LENGTH = 2000;
function sanitizeAnswer(text) {
  if (typeof text !== "string") return "";
  const withoutControls = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  const withoutTags = withoutControls.replace(/<[^>]*>/g, "");
  const withoutMarkup = withoutTags.replace(/[<>"`]/g, "");
  return withoutMarkup.replace(/\s+/g, " ").trim().slice(0, MAX_ANSWER_LENGTH);
}

// REQ: coach_prompt_safety - prompt debug (the full prompt text) goes to
// the client only outside production. Production keeps the prompt in the
// server-side log, but the client answer carries no debug.
function debugAllowed() {
  return process.env.NODE_ENV !== "production";
}

function publicDebug(debug) {
  return debugAllowed() ? debug : null;
}

// REQ: coach_prompt_safety - opening names reach the prompt only through
// a strict character set: book data with anything else becomes a fixed
// "unknown" label instead of prompt text.
function safeOpeningName(opening) {
  if (typeof opening !== "string" || opening.length === 0 || opening.length > 160) {
    return "okänd öppning";
  }
  if (!/^[\p{L}\p{N} \t'’`,.:;()\-–—·/&]+$/u.test(opening)) return "okänd öppning";
  return opening;
}

function defaultLogPath() {
  return process.env.COACH_LOG_PATH ?? path.join(process.cwd(), "logs", "coach.jsonl");
}

// English piece type (FEN/model names) to Swedish.
const PIECE_SV = {
  king: "kung",
  queen: "dam",
  rook: "torn",
  bishop: "löpare",
  knight: "springare",
  pawn: "bonde",
};

// English SAN piece letter to Swedish ("Qh7" -> "Dh7").
const SAN_LETTER_SV = { K: "K", Q: "D", R: "T", B: "L", N: "S" };

// REQ: coach_game - free-text Swedish notation: English piece letters in
// move-like tokens become S/L/T/D (K stays), squares like e4 and
// castling stay unchanged. Idempotent: Swedish letters never match.
const FREE_SV = { K: "K", Q: "D", R: "T", B: "L", N: "S", k: "K", q: "D", r: "T", b: "L", n: "S" };
function swedishFreeText(text) {
  if (typeof text !== "string" || text.length === 0) return text;
  const step = text
    .replace(
      /(?<![A-Za-z])([NBRQKnbrqk])(?=[a-h1-8x])([a-h1-8]*x?[a-h][1-8](?:=[NBRQnbrq])?[+#]?)/g,
      (whole, first, rest) => `${FREE_SV[first] ?? first}${rest}`,
    )
    .replace(/=([NBRQnbrq])(?![A-Za-z])/g, (whole, piece) => `=${FREE_SV[piece] ?? piece}`);
  return step;
}

const LEVEL_SV = {
  1: "nybörjare",
  2: "lätt",
  3: "medel",
  4: "avancerad",
  5: "expert",
};

const OPPONENT_SV = {
  classic: "klassisk dator",
  stockfish: "Stockfish",
  maia: "Maia (mänsklig stil)",
  "maia-adaptive": "anpassad Maia",
  // REQ: mixed_opponent - the coach prompt names the pooled opponent
  // instead of falling back to the classic name.
  mixed: "Mixed (alla tre modellerna)",
};

// Square -> { type, color } from the FEN placement field.
function fenPieces(fen) {
  const out = new Map();
  const placement = String(fen).split(" ")[0].split("/");
  const files = "abcdefgh";
  for (let row = 0; row < placement.length && row < 8; row++) {
    let file = 0;
    for (const char of placement[row]) {
      if (char >= "1" && char <= "8") {
        file += Number(char);
        continue;
      }
      const type = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" }[
        char.toLowerCase()
      ];
      if (type === undefined || file >= 8) continue;
      out.set(`${files[file]}${8 - row}`, {
        type,
        color: char === char.toUpperCase() ? "white" : "black",
      });
      file += 1;
    }
  }
  return out;
}

// REQ: coach_hint - the side to move always comes from the FEN.
function sideToMoveSv(fen) {
  return String(fen).split(" ")[1] === "b" ? "svart" : "vit";
}

function pieceSv(type) {
  return PIECE_SV[type] ?? type;
}

// English SAN (from the analysis module) to Swedish SAN.
function swedishSan(san) {
  if (typeof san !== "string" || san.length === 0) return san;
  let out = san;
  if (SAN_LETTER_SV[out[0]] !== undefined) out = SAN_LETTER_SV[out[0]] + out.slice(1);
  out = out.replace(/=([QRBN])/, (match) => `=${SAN_LETTER_SV[match[1]]}`);
  return out;
}

// REQ: coach_feedback, coach_hint - every move reads "Dh7 (dam d3→h7)": Swedish SAN
// with the piece name and squares, never LAN.
function formatMove(move, pieces) {
  if (move === null || move === undefined) return "";
  if (typeof move === "string") return swedishSan(move);
  const san = swedishSan(move.san ?? "");
  if (!move.from || !move.to) return san;
  const piece = move.piece ?? pieces.get(move.from) ?? null;
  const name = piece !== null ? pieceSv(piece.type) : "pjäs";
  // REQ: coach_feedback, coach_hint - captures name both pieces ("Lxc7 (löpare d8 slår
  // bonde c7)") so the model cannot mistake the mover for the victim.
  const captured = move.captured ?? move.capture ?? null;
  if (captured) return `${san} (${name} ${move.from} slår ${pieceSv(captured.type)} ${move.to})`;
  return `${san} (${name} ${move.from}→${move.to})`;
}

function joinSv(words) {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} och ${words[words.length - 1]}`;
}

// REQ: coach_feedback, coach_hint - every evaluation from White's perspective, in
// Swedish words.
function evaluationText(score) {
  if (score === null || score === undefined) return "ingen utvärdering";
  if (score.mate !== null && score.mate !== undefined) {
    return score.mate > 0 ? `vit sätter matt i ${score.mate}` : `svart sätter matt i ${-score.mate}`;
  }
  const abs = Math.abs(score.cp);
  const side = score.cp >= 0 ? "vit" : "svart";
  const words =
    abs < 30
      ? "jämnt"
      : abs < 100
        ? `liten fördel för ${side}`
        : abs < 300
          ? `klar fördel för ${side}`
          : `${side} vinner stort`;
  return `${score.cp >= 0 ? "+" : ""}${(score.cp / 100).toFixed(2)} (${words})`;
}

function historyText(history, pieces) {
  if (history.length === 0) return "inga drag spelade ännu";
  const numbered = [];
  for (let i = 0; i < history.length; i += 2) {
    const moveNo = Math.floor(i / 2) + 1;
    const white = formatMove(history[i], pieces);
    const black = history[i + 1];
    numbered.push(
      black === undefined ? `${moveNo}. ${white}` : `${moveNo}. ${white} ${formatMove(black, pieces)}`,
    );
  }
  return numbered.join(" ");
}

function percent(probability) {
  return `${Math.round(probability * 100)} %`;
}

function maiaText(probs, pieces) {
  if (!probs || probs.length === 0) return "inga data";
  return probs
    .slice(0, 3)
    .map((entry) => `${formatMove(entry, pieces)} (${percent(entry.probability)})`)
    .join(", ");
}

function recentText(recents, pieces) {
  if (recents.length === 0) return "inga ännu";
  return recents
    .map((recent) => {
      const score = recent.analysis?.stockfish?.score;
      // maiaTop is resolved against that position's board; the current
      // board would name the wrong pieces.
      const top = recent.maiaTop ?? null;
      const parts = [`efter ${recent.san ? formatMove(recent, pieces) : "start"}`];
      parts.push(`Stockfish: ${evaluationText(score ?? null)}`);
      if (top && top.san) parts.push(`Maia: ${formatMove(top, pieces)} (${percent(top.probability)})`);
      return `- ${parts.join("; ")}`;
    })
    .join("\n");
}

function pieceOn(pieces, square) {
  const found = pieces.get(square);
  return found === undefined ? null : found;
}

function describeSquare(pieces, square) {
  const piece = pieceOn(pieces, square);
  return piece === null ? square : `${pieceSv(piece.type)} ${square}`;
}

function sideList(pieces, squares) {
  if (squares.length === 0) return "inga";
  return squares.map((square) => describeSquare(pieces, square)).join(", ");
}

function factsText(facts, pieces) {
  if (!facts) return [];
  const unprotected = facts.unprotected ?? { white: [], black: [] };
  const lines = [
    `Hängande pjäser: vit: ${sideList(pieces, facts.hanging?.white ?? [])}; svart: ${sideList(pieces, facts.hanging?.black ?? [])}.`,
    `Oskyddade pjäser (saknar skydd): vit: ${unprotectedList(pieces, unprotected.white ?? [])}; svart: ${unprotectedList(pieces, unprotected.black ?? [])}.`,
    `Bindningar: ${pinsText(facts.pins ?? [], pieces)}.`,
    `Hot: vit: ${threatList(facts.threats?.white ?? [], pieces)}; svart: ${threatList(facts.threats?.black ?? [], pieces)}.`,
    `Överbelastade försvarare: ${overloadText(facts.overload ?? { white: [], black: [] }, pieces)}.`,
  ];
  return lines;
}

function unprotectedList(pieces, squares) {
  return sideList(pieces, squares);
}

function pinsText(pins, pieces) {
  if (pins.length === 0) return "inga";
  return pins
    .map((pin) => {
      const kind = pin.absolute ? "absolut" : "relativ";
      return `${describeSquare(pieces, pin.pinned)} bunden av ${describeSquare(pieces, pin.pinner)} mot ${describeSquare(pieces, pin.target)} (${kind})`;
    })
    .join("; ");
}

function threatList(threats, pieces) {
  if (threats.length === 0) return "inga";
  return threats.map((threat) => formatMove(threat, pieces)).join(", ");
}

function overloadText(overload, pieces) {
  const entries = [...(overload.white ?? []), ...(overload.black ?? [])];
  if (entries.length === 0) return "inga";
  return entries
    .map((entry) => `${describeSquare(pieces, entry.piece)} (enda skyddet för ${entry.defends.join(", ")})`)
    .join("; ");
}

// REQ: coach_hint - what the best move attacks and protects, with
// piece names: "Dh7 angriper oskyddat torn g8 och bonde g7".
function bestDetailText(detail, pieces, opponentName) {
  if (!detail) return [];
  const lines = [`Bästa draget: ${formatMove(detail, pieces)}.`];
  const extra = [];
  if (detail.capture) {
    extra.push(`tar ${pieceSv(detail.capture.type)} på ${detail.to}`);
  }
  const attacks = (detail.attacks ?? []).map((attack) => {
    const base = describeSquare(pieces, attack.square);
    return attack.unprotected ? `${base} (saknar skydd)` : base;
  });
  if (attacks.length > 0) extra.push(`angriper ${joinSv(attacks)}`);
  const protects = (detail.protects ?? []).map((square) => describeSquare(pieces, square));
  if (protects.length > 0) {
    extra.push(`skyddar ${joinSv(protects)}`);
  } else {
    extra.push("skyddar inget nytt");
  }
  if (detail.isMate) extra.push("matt");
  else if (detail.isCheck) extra.push("schack");
  if (extra.length > 0) lines.push(`Draget ${extra.join(", ")}.`);
  if (detail.gained > 0) lines.push(`Draget vinner material (ungefär ${unitsText(detail.gained)}).`);
  if ((detail.createsPins ?? []).length > 0) {
    lines.push(`Draget skapar bindning: ${pinsText(detail.createsPins, pieces)}.`);
  }
  if ((detail.leftHanging ?? []).length > 0) {
    lines.push(`Efter draget hänger: ${sideList(pieces, detail.leftHanging)}.`);
  }
  const allowed = allowedText(detail.allowed, pieces);
  if (allowed !== null) lines.push(`Draget ger ${opponentName ?? "motståndaren"}: ${allowed}.`);
  return lines;
}

// "1 bondeenhet", "3 bondeenheter".
function unitsText(units) {
  const n = Math.round(units * 10) / 10;
  return `${String(n).replace(".", ",")} ${n === 1 ? "bondeenhet" : "bondeenheter"}`;
}

function pointsText(points) {
  const n = Math.round(points * 10) / 10;
  return `${String(n).replace(".", ",")} procentenheter`;
}

const PLURAL_SV = { queen: ["dam", "damer"], rook: ["torn", "torn"], bishop: ["löpare", "löpare"], knight: ["springare", "springare"], pawn: ["bonde", "bönder"] };

function pieceCountsText(counts) {
  const parts = [];
  for (const type of ["queen", "rook", "bishop", "knight", "pawn"]) {
    const n = counts?.[type] ?? 0;
    if (n === 0) continue;
    parts.push(n === 1 ? PLURAL_SV[type][0] : `${n} ${PLURAL_SV[type][1]}`);
  }
  return parts.length === 0 ? "bara kungen" : joinSv(parts);
}

// REQ: coach_hint - material balance in pawn units plus the pieces left.
function materialText(material) {
  if (!material) return null;
  const white = material.white.total;
  const black = material.black.total;
  const diff = white - black;
  const lead =
    diff === 0 ? "lika material" : `${diff > 0 ? "vit" : "svart"} leder med ${unitsText(Math.abs(diff))}`;
  return (
    `Material: vit ${white}, svart ${black} (${lead}). ` +
    `Vit har ${pieceCountsText(material.white.counts)}; svart har ${pieceCountsText(material.black.counts)}.`
  );
}

function statusText(position, side) {
  if (!position) return null;
  if (position.outcome === "checkmate") return `Partiet är slut: ${side} är matt.`;
  if (position.outcome === "stalemate") return `Partiet är slut: patt (remi), ${side} har inga lagliga drag.`;
  if (position.inCheck) return `${side === "vit" ? "Vit" : "Svart"} står i schack.`;
  return null;
}

// Mates, winning captures (with gain) and checks for one side, as bullet
// text; null when there is nothing.
function tacticsLines(threats, pieces, { includeChecks = true } = {}) {
  if (!threats) return [];
  const lines = [];
  if (threats.mateIn1.length > 0) {
    lines.push(`- Matt i ett drag: ${threats.mateIn1.map((m) => formatMove(m, pieces)).join(", ")}.`);
  }
  if (threats.mateIn2.length > 0) {
    lines.push(`- Matt i två drag, med början: ${threats.mateIn2.map((m) => formatMove(m, pieces)).join(", ")}.`);
  }
  if (threats.captures.length > 0) {
    const captures = threats.captures
      .slice(0, 3)
      .map((m) => `${formatMove(m, pieces)} vinner ungefär ${unitsText(m.gain)}`);
    lines.push(`- Lönsamma slag: ${captures.join("; ")}.`);
  }
  if (includeChecks && threats.checks.length > 0) {
    lines.push(`- Schackar: ${threats.checks.slice(0, 4).map((m) => formatMove(m, pieces)).join(", ")}.`);
  }
  return lines;
}

// What a move hands the opponent: mates and winning captures only.
function allowedText(threats, pieces) {
  if (!threats) return null;
  const parts = [];
  if (threats.mateIn1.length > 0) parts.push(`matt i ett drag (${threats.mateIn1.map((m) => formatMove(m, pieces)).join(", ")})`);
  if (threats.mateIn2.length > 0) parts.push(`matt i två drag (med början ${threats.mateIn2.map((m) => formatMove(m, pieces)).join(", ")})`);
  for (const capture of threats.captures.slice(0, 2)) {
    parts.push(`${formatMove(capture, pieces)} som vinner ungefär ${unitsText(capture.gain)}`);
  }
  return parts.length === 0 ? null : parts.join("; ");
}

// Only x-rays that end on an enemy piece are worth the model's attention.
function xrayText(xrays, pieces) {
  const relevant = (xrays ?? []).filter((x) => {
    const slider = pieceOn(pieces, x.slider);
    const target = pieceOn(pieces, x.target);
    return slider !== null && target !== null && target.color !== slider.color;
  });
  if (relevant.length === 0) return "inga";
  return relevant
    .slice(0, 4)
    .map((x) => `${describeSquare(pieces, x.slider)} genom ${describeSquare(pieces, x.blocker)} mot ${describeSquare(pieces, x.target)}`)
    .join("; ");
}

function sideName(color) {
  return color === "black" ? "svart" : "vit";
}

// REQ: coach_feedback, coach_hint - the last move: who, how the evaluation moved for
// that side, how it compares with the engine's first choice, and what it
// left behind or allowed.
function lastMoveLines(last, pieces, input) {
  if (!last) return ["- Inga drag spelade ännu."];
  const vsComputer = input.mode === undefined || input.mode === "vs-computer";
  const who =
    vsComputer && last.mover === input.humanColor
      ? `Du (${sideName(last.mover)})`
      : vsComputer
        ? `Motståndaren (${sideName(last.mover)})`
        : sideName(last.mover) === "vit" ? "Vit" : "Svart";
  const lines = [`- ${who} spelade ${formatMove(last, pieces)}.`];
  if (last.evalBefore && last.evalAfter) {
    lines.push(`- Värderingen gick från ${evaluationText(last.evalBefore)} till ${evaluationText(last.evalAfter)}.`);
  }
  const best = last.bestBefore ? formatMove(last.bestBefore, pieces) : null;
  if (last.wasBest) {
    lines.push("- Det var motorns förstaval.");
  } else if (last.lossWp !== null && last.lossWp !== undefined) {
    // Same win-chance classes as the profile precision tag.
    const lost = pointsText(last.lossWp);
    const vs = best ? ` än motorns förstaval ${best}` : "";
    const verdict =
      last.lossWp < 5
        ? `Ett bra drag, nästan lika bra som motorns förstaval${best ? ` ${best}` : ""}.`
        : last.lossWp < 10
          ? `En liten onoggrannhet (ungefär ${lost} sämre${vs}).`
          : last.lossWp < 15
            ? `Ett misstag (ungefär ${lost} sämre${vs}).`
            : `Ett grovt misstag (ungefär ${lost} sämre${vs}).`;
    lines.push(`- Bedömning för ${sideName(last.mover)}: ${verdict}`);
  } else if (last.loss !== null && last.loss !== undefined) {
    const lost = unitsText(last.loss / 100);
    const vs = best ? ` än motorns förstaval ${best}` : "";
    const verdict =
      last.loss <= 30
        ? `Ett bra drag, nästan lika bra som motorns förstaval${best ? ` ${best}` : ""}.`
        : last.loss <= 80
          ? `En liten onoggrannhet (ungefär ${lost} sämre${vs}).`
          : last.loss <= 200
            ? `Ett misstag (ungefär ${lost} sämre${vs}).`
            : `Ett grovt misstag (ungefär ${lost} sämre${vs}).`;
    lines.push(`- Bedömning för ${sideName(last.mover)}: ${verdict}`);
  }
  if (last.gained > 0) lines.push(`- Draget vann material (ungefär ${unitsText(last.gained)}).`);
  if ((last.leftHanging ?? []).length > 0) lines.push(`- Lämnade hängande: ${sideList(pieces, last.leftHanging)}.`);
  if ((last.lessDefended ?? []).length > 0) lines.push(`- Försvagade skyddet av: ${sideList(pieces, last.lessDefended)}.`);
  if ((last.createsPins ?? []).length > 0) lines.push(`- Skapade bindning: ${pinsText(last.createsPins, pieces)}.`);
  if ((last.breaksPins ?? []).length > 0) lines.push(`- Bröt bindning av: ${sideList(pieces, last.breaksPins)}.`);
  const allowed = allowedText(last.allowed, pieces);
  if (allowed !== null) lines.push(`- Det gav ${sideLabel(other(last.mover), input)}: ${allowed}.`);
  return lines;
}

function other(color) {
  return color === "white" ? "black" : "white";
}

// "dig (vit)" for the player, "vit"/"svart" otherwise: never the ambiguous
// "motståndaren".
function sideLabel(color, input) {
  const vsComputer = input.mode === undefined || input.mode === "vs-computer";
  return vsComputer && color === input.humanColor ? `dig (${sideName(color)})` : sideName(color);
}

function levelSv(level) {
  return LEVEL_SV[level] ?? "medel";
}

// REQ: opening_names - the prompt's own opening section: the known name
// or "ingen" when the line left the book. With the toggle off the input
// field is undefined and the section is omitted entirely, leaving the
// prompt byte-identical to before.
function openingLines(label, opening) {
  if (opening === undefined) return [];
  if (opening === null) return ["", "# Öppning", `${label}: ingen`];
  // REQ: coach_prompt_safety - the name passes the strict opening rules.
  return ["", "# Öppning", `${label}: ${safeOpeningName(opening)}`];
}

function opponentSv(opponent) {
  return OPPONENT_SV[opponent] ?? OPPONENT_SV.classic;
}

function playerText(input) {
  const color = input.humanColor === "black" ? "svart" : "vit";
  // REQ: coach_prompt_safety - only a finite rating reaches the prompt;
  // anything else states that the rating is unknown.
  const maiaRating = Number.isFinite(input.maiaRating) ? input.maiaRating : "okänd";
  const rating = `Din ungefärliga rating: ${maiaRating}.`;
  if (input.mode !== undefined && input.mode !== "vs-computer") {
    return `Du spelar ${color}. ${rating} Parti mellan två spelare (ingen datormotståndare).`;
  }
  // REQ: adaptive_opponent - the adaptive opponent shows up as a plain
  // fact (picked level), never the internal setup.
  if (input.adaptive !== null && input.adaptive !== undefined) {
    return `Du spelar ${color}. ${rating} Motståndare: anpassad Maia (vald nivå ${input.adaptive.level}).`;
  }
  return (
    `Du spelar ${color}. ${rating} ` +
    `Motståndare: ${opponentSv(input.opponent)} (svårighetsgrad: ${levelSv(input.level)}).`
  );
}

// REQ: player_profile - "# Spelarprofil", built server-side from the
// profile: rating and clean moves (or too little data), the strongest
// and weakest skills with at least 10 occasions by recent share, and –
// on the player's turn – a note when the position is an occasion for a
// weak skill. Internal skill keys never reach the prompt; only the
// profile page's plain-text names do.
const PROFILE_SKILL_ORDER = ["pjassakerhet", "se_hot", "se_materialvinst", "se_matt", "precision"];

const PROFILE_SKILL_NAMES = {
  pjassakerhet: "Pjässäkerhet",
  se_hot: "Se hot",
  se_materialvinst: "Se materialvinster",
  se_matt: "Se matt",
  precision: "Precision",
};

function profileOccasionText(key, position) {
  if (position === null || position === undefined) return null;
  const chances = position.chances ?? {};
  const threats = position.opponentThreats ?? {};
  const mateNow =
    (chances.mateIn1 ?? []).length > 0 || (chances.mateIn2 ?? []).length > 0;
  const threatened =
    (threats.captures ?? []).length > 0 ||
    (threats.mateIn1 ?? []).length > 0 ||
    (threats.mateIn2 ?? []).length > 0;
  if (key === "se_materialvinst" && (chances.captures ?? []).length > 0) return "ett lönsamt slag";
  if (key === "se_matt" && mateNow) return "matt";
  if (key === "se_hot" && threatened) return "ett hot att möta";
  return null;
}

function profileSection(profile, toMoveIsPlayer, position) {
  if (profile === null || profile === undefined || typeof profile.cleanMoves !== "number") {
    return ["- Ingen profil ännu."];
  }
  const lines = [`- Spelade rena drag: ${profile.cleanMoves}.`];
  const rating = profile.ratingEstimate;
  if (rating === null || rating === undefined || rating.rating === null || rating.rating === undefined) {
    lines.push("- Rating: För lite data ännu.");
  } else {
    lines.push(`- Rating: ~${rating.rating} (±${rating.uncertainty}, ${rating.moves} drag).`);
  }
  const skills = PROFILE_SKILL_ORDER.map((key) => ({
    key,
    name: PROFILE_SKILL_NAMES[key],
    ...(profile.skills?.[key] ?? {}),
  })).filter((skill) => (skill.occasions ?? 0) >= 10);
  if (skills.length === 0) {
    lines.push("- För lite data ännu för att säga något om styrkor och svagheter.");
    return lines;
  }
  const rateOf = (skill) => skill.recentRate ?? skill.rate ?? 0;
  const nOf = (skill) => skill.recentN ?? skill.occasions;
  const ranked = [...skills].sort((a, b) => rateOf(b) - rateOf(a));
  const line = (label, skill) => {
    const rate = rateOf(skill);
    const n = nOf(skill);
    const hits = Math.round(rate * n);
    return (
      `- ${label}: ${skill.name} – lyckas i ${hits} av ${n} fall den senaste tiden ` +
      `(${Math.round(rate * 100)} %).`
    );
  };
  if (ranked.length === 1) {
    lines.push(line(rateOf(ranked[0]) >= 0.5 ? "Styrka" : "Svaghet", ranked[0]));
  } else {
    lines.push(line("Styrka", ranked[0]));
    lines.push(line("Svaghet", ranked[ranked.length - 1]));
  }
  if (toMoveIsPlayer) {
    for (const skill of skills) {
      if (rateOf(skill) >= 0.5) continue;
      const occasion = profileOccasionText(skill.key, position);
      if (occasion !== null) {
        const n = nOf(skill);
        const misses = n - Math.round(rateOf(skill) * n);
        lines.push(`- Här finns ${occasion} – en typ av läge du missar i ${misses} av ${n} fall.`);
      }
    }
  }
  return lines;
}

// REQ: coach_hint - the full prompt. History, current position with its
// engine analysis and position facts, best move with what it attacks and
// protects, recent positions with theirs, and the player's color, rating
// and opponent in plain text: everything the model needs, nothing the
// client wrote.
// REQ: coach_hint - the instructions to the model. The facts below them
// are computed (engines + analysis module) and authoritative.
const INSTRUCTIONS = [
  "Du är en schacklärare som coachar en spelare under ett parti. Målet är att spelaren ska lära sig att tänka själv, inte bara få rätt drag.",
  "Underlaget nedan är beräknat av schackmotorer och en analysmodul och är korrekt. Använd bara det: hitta inte på egna varianter, värderingar eller pjäsplaceringar.",
  "Värderingar anges alltid ur vits perspektiv: plus betyder fördel för vit, minus fördel för svart.",
  "Pjäser och rutor i underlaget är exakta. I \"Lxc7 (löpare d8 slår bonde c7)\" är det löparen som drar och bonden som slås: blanda aldrig ihop pjäsen som drar med pjäsen som slås, och kontrollera under Pjässäkerhet vilken pjäs som står på en ruta innan du nämner den.",
  "",
  "Så här svarar du:",
  "- Svara på svenska, i 2-4 korta meningar, direkt till spelaren (du).",
  "- Anpassa förklaringen efter spelarens rating i Spelarprofilen (eller allmän schacknivå när rating saknas).",
  "- Använd Spelarprofilen för att välja vad som betonas: när ställningen ger tillfälle, lägg tyngdpunkten på spelarens svagheter.",
  "- Påstå aldrig mer om spelaren än vad profilen visar: utan rating eller med för lite data säger du inget om spelarens styrkor, svagheter eller nivå.",
  "- Välj det viktigaste, i den här ordningen:",
  "  1. Partiet är slut: sammanfatta kort varför.",
  "  2. Spelarens senaste drag var ett misstag: förklara vänligt vad det tillät och vilken idé som hade varit bättre.",
  "  3. Det finns ett direkt taktiskt motiv (matt, lönsamt slag, hängande pjäs, ett hot som måste mötas): peka på det.",
  "  4. Annars: en plan eller princip som passar ställningen (pjäsaktivitet, kungsäkerhet, svaga punkter, bondestruktur).",
  "- Ge hellre en ledtråd om vad man ska titta på än facit. Nämn ett konkret drag bara när det behövs (matt, avgörande materialvinst eller ett hot som måste mötas), och skriv det som i underlaget, t.ex. \"Dh7\".",
  "- Är det motståndarens tur: kommentera spelarens senaste drag och vad motståndaren nu hotar, och föreslå inte motståndarens drag.",
  "- Nämn inte siffervärderingar, FEN, motornamn eller motortermer. Avslöja aldrig att du är en språkmodell.",
];

// REQ: coach_hint - the prompt facts grouped for the model. History,
// current position with check/mate status, material and evaluation, the
// last move with its consequences, the side to move's chances (best move
// with what it attacks and protects, winning captures, mates), the
// opponent's threats, piece safety, human move probabilities and recent
// evaluations, with the player's color, rating and opponent in plain
// text: everything the model needs, nothing the client wrote. Shared by
// the hint prompt; the feedback prompt never sees these facts.
function coachFactsLines(input) {
  const pieces = fenPieces(input.fen);
  const side = sideToMoveSv(input.fen);
  const position = input.position ?? null;
  const toMoveIsPlayer =
    (input.mode === undefined || input.mode === "vs-computer") &&
    (input.humanColor === "black" ? "svart" : "vit") === side;
  const lines = [
    "# Spelaren",
    playerText(input),
    "",
    "# Spelarprofil",
    ...profileSection(input.profile, toMoveIsPlayer, position),
    "",
    "# Ställningen",
  ];
  lines.push(`Ställning (FEN): ${input.fen}`);
  lines.push(
    `${side === "vit" ? "Vit drar" : "Svart drar"}${
      input.mode === undefined || input.mode === "vs-computer" ? (toMoveIsPlayer ? " (din tur)." : " (motståndarens tur).") : "."
    }`,
  );
  const status = statusText(position, side);
  if (status !== null) lines.push(status);
  const material = materialText(position?.material ?? null);
  if (material !== null) lines.push(material);
  lines.push(`Aktuell Stockfish-utvärdering (ur vits perspektiv): ${evaluationText(input.stockfish?.score ?? null)}.`);
  lines.push(`Drag spelade: ${historyText(input.history, pieces)}`);

  if (input.lastMove !== undefined) {
    lines.push("", "# Senaste draget", ...lastMoveLines(input.lastMove, pieces, input));
  }

  lines.push("", `# Möjligheter för ${side} (som drar)`);
  const line = (input.bestLine ?? []).map((move) => formatMove(move, pieces)).filter(Boolean);
  if (line.length > 0) {
    lines.push(`Bästa linjen: ${line.join(" ")}.`);
  } else if (input.stockfish?.lines?.[0]?.pv?.length > 0) {
    // Unresolved engine line (should not happen via the session path,
    // which resolves every move before calling): never leak LAN.
    lines.push("Bästa linjen: ingen upplöst linje.");
  }
  lines.push(...bestDetailText(input.bestDetail ?? null, pieces, side === "vit" ? "svart" : "vit"));
  if (position?.chances) {
    const chances = tacticsLines(position.chances, pieces);
    lines.push(...(chances.length > 0 ? chances : ["- Inga matter, schackar eller lönsamma slag just nu."]));
  }
  lines.push(
    `Mänskliga drag vid spelarens nivå (Maia, rating ${input.maiaRating}): ${maiaText(input.maia?.probs, pieces)}.`,
  );

  if (position?.opponentThreats) {
    const opponent = side === "vit" ? "svart" : "vit";
    const threats = tacticsLines(position.opponentThreats, pieces, { includeChecks: false });
    lines.push(
      "",
      `# Hot från ${opponent} (om ${opponent} fick dra nu)`,
      ...(threats.length > 0 ? threats : ["- Inga matthot eller lönsamma slag."]),
    );
  }

  lines.push("", "# Pjässäkerhet");
  const facts = factsText(input.facts ?? null, pieces);
  // With full position data the threat line is covered by the sections above.
  lines.push(...(position ? facts.filter((fact) => !fact.startsWith("Hot:")) : facts));
  if (position) lines.push(`Röntgenangrepp: ${xrayText(position.xrays, pieces)}.`);

  lines.push("", "# Tidigare ställningar", recentText(input.recents, pieces));
  return lines;
}

// REQ: coach_hint - the full prompt: instructions, then the shared
// facts. Byte-identical to before the split so existing prompt tests
// keep pinning the same output.
function buildCoachPrompt(input) {
  return [...INSTRUCTIONS, "", ...coachFactsLines(input)].join("\n");
}

// REQ: coach_hint - hint instructions per level. Level 1 is a general
// theme or area and never names a piece, a square, or a move; level 2
// may name which piece matters or what is threatened, but never the
// whole move. The same computed, authoritative facts sit below both.
const HINT_INSTRUCTIONS = {
  1: [
    "Du är en schacklärare som ger ett tips om den aktuella ställningen. Spelaren har bett om det första, allmänna tipset.",
    "Underlaget nedan är beräknat av schackmotorer och en analysmodul och är korrekt. Använd bara det: hitta inte på egna varianter, värderingar eller pjäsplaceringar.",
    "Värderingar anges alltid ur vits perspektiv: plus betyder fördel för vit, minus fördel för svart.",
    "Pjäser och rutor i underlaget är exakta.",
    "",
    "Så här svarar du:",
    "- Ge EN allmän ledtråd: ett tema eller område att titta på (till exempel kungsangrepp, svaga fält eller pjäsaktivitet).",
    "- Nämn ALDRIG någon pjäs, någon ruta eller något drag. Inte ens indirekt.",
    "- Högst 2 meningar på svenska, direkt till spelaren (du).",
    "- Anpassa förklaringen efter spelarens rating i Spelarprofilen.",
    "- Nämn inte siffervärderingar, FEN, motornamn eller motortermer. Avslöja aldrig att du är en språkmodell.",
  ],
  2: [
    "Du är en schacklärare som ger ett fördjupat tips om den aktuella ställningen. Spelaren har redan fått en allmän ledtråd och ber om Mer tips.",
    "Underlaget nedan är beräknat av schackmotorer och en analysmodul och är korrekt. Använd bara det: hitta inte på egna varianter, värderingar eller pjäsplaceringar.",
    "Värderingar anges alltid ur vits perspektiv: plus betyder fördel för vit, minus fördel för svart.",
    "Pjäser och rutor i underlaget är exakta.",
    "",
    "Så här svarar du:",
    "- Ge en konkretare ledtråd: du får nämna vilken pjäs som är viktig eller vad som är hotat, men avslöja aldrig hela draget.",
    "- Högst 2 meningar på svenska, direkt till spelaren (du).",
    "- Anpassa förklaringen efter spelarens rating i Spelarprofilen.",
    "- Nämn inte siffervärderingar, FEN, motornamn eller motortermer. Avslöja aldrig att du är en språkmodell.",
  ],
};

// REQ: coach_hint - level 1 shows only themes: whether a winning
// capture, a mate threat, or an opponent threat exists, plus side to
// move, status, material, evaluation words, and the move count. No SAN,
// squares, FEN, best line, Maia moves, recents, or piece-square facts.
function hintThemeLines(position) {
  const has = (list) => (list ?? []).length > 0;
  const chances = position?.chances ?? null;
  const opp = position?.opponentThreats ?? null;
  return [
    `- Lönsamt slag: ${has(chances?.captures) ? "finns" : "finns inte"}.`,
    `- Matthot: ${has(chances?.mateIn1) || has(chances?.mateIn2) ? "finns" : "finns inte"}.`,
    `- Hot från motståndaren: ${has(opp?.captures) || has(opp?.mateIn1) || has(opp?.mateIn2) ? "finns" : "finns inte"}.`,
  ];
}

// REQ: coach_hint - the full hint prompt with redacted facts. The level
// instructions come first; below them only what the level may reveal.
// Level 1 is themes only (no moves, squares, or FEN anywhere). Level 2
// names threats and hanging pieces but never the best move: no best
// move, best line, best detail, Maia moves, engine PVs, or FEN line.
// The same input shape as the old per-position prompt feeds both; the
// redaction below decides what each level sees.
function buildHintPrompt(input, hintLevel, extraInstructions = null) {
  const level = hintLevel === 2 ? 2 : 1;
  const pieces = fenPieces(input.fen);
  const side = sideToMoveSv(input.fen);
  const position = input.position ?? null;
  const toMoveIsPlayer =
    (input.mode === undefined || input.mode === "vs-computer") &&
    (input.humanColor === "black" ? "svart" : "vit") === side;
  const turnLine = `${side === "vit" ? "Vit drar" : "Svart drar"}${
    input.mode === undefined || input.mode === "vs-computer" ? (toMoveIsPlayer ? " (din tur)." : " (motståndarens tur).") : "."
  }`;
  const lines = [
    ...(HINT_INSTRUCTIONS[level] ?? HINT_INSTRUCTIONS[1]),
    ...(extraInstructions ?? []),
    "",
    "# Spelaren",
    playerText(input),
    "",
    "# Spelarprofil",
    ...profileSection(input.profile, toMoveIsPlayer, position),
    "",
    "# Ställningen",
    turnLine,
  ];
  const status = statusText(position, side);
  if (status !== null) lines.push(status);
  const material = materialText(position?.material ?? null);
  if (material !== null) lines.push(material);
  lines.push(`Aktuell Stockfish-utvärdering (ur vits perspektiv): ${evaluationText(input.stockfish?.score ?? null)}.`);
  // REQ: opening_names - hints name the current opening state: a fact
  // about the position, never a piece, square, or move tip.
  lines.push(...openingLines("Aktuell", input.opening));
  if (level === 1) {
    lines.push(`Drag spelade: ${(input.history ?? []).length}.`, "", "# Teman", ...hintThemeLines(position));
    return lines.join("\n");
  }
  lines.push(`Drag spelade: ${historyText(input.history, pieces)}`);
  if (input.lastMove !== undefined) {
    lines.push("", "# Senaste draget", ...lastMoveLines(input.lastMove, pieces, input));
  }
  lines.push("", `# Möjligheter för ${side} (som drar)`);
  if (position?.chances) {
    const chances = tacticsLines(position.chances, pieces);
    lines.push(...(chances.length > 0 ? chances : ["- Inga matter, schackar eller lönsamma slag just nu."]));
  }
  if (position?.opponentThreats) {
    const opponent = side === "vit" ? "svart" : "vit";
    const threats = tacticsLines(position.opponentThreats, pieces, { includeChecks: false });
    lines.push(
      "",
      `# Hot från ${opponent} (om ${opponent} fick dra nu)`,
      ...(threats.length > 0 ? threats : ["- Inga matthot eller lönsamma slag."]),
    );
  }
  lines.push("", "# Pjässäkerhet");
  const facts = factsText(input.facts ?? null, pieces);
  if (position) lines.push(...facts.filter((fact) => !fact.startsWith("Hot:")));
  else lines.push(...facts);
  if (position) lines.push(`Röntgenangrepp: ${xrayText(position.xrays, pieces)}.`);
  return lines.join("\n");
}

// Fallback answers when even the sharpened retry leaks: fixed, general,
// and passing the level's own check.
const HINT_FALLBACK = {
  1: "Titta på vilka pjäser som står dåligt och vilka fält som är svaga. Förbättra din sämsta pjäs.",
  2: "En av dina pjäser kan bli mer aktiv närmare centrum, och motståndaren har en svag punkt att sikta på.",
};

// REQ: coach_history - the coach's own two previous feedback texts, so
// it avoids repeating itself and builds on earlier points. Only real
// shown model texts qualify (never fake or fallback answers, never
// hints); each text is truncated to about 500 characters and quoted
// oldest first in its own section at the end of the prompt. With no
// history the section is omitted entirely, keeping the prompt
// byte-identical to before.
const MAX_HISTORY_ITEMS = 2;
const MAX_HISTORY_CHARS = 500;

function truncateHistoryText(text) {
  return String(text).slice(0, MAX_HISTORY_CHARS);
}

// Older texts keep their original order: the latest is always last and
// marked as such, so the model sees what is newest without move numbers.
function historySection(history) {
  const items = (Array.isArray(history) ? history : [])
    .filter((entry) => typeof entry === "string" && entry.trim().length > 0)
    .slice(-MAX_HISTORY_ITEMS)
    .map((entry) => sanitizeAnswer(truncateHistoryText(entry)));
  if (items.length === 0) return [];
  const lines = [
    "",
    "# Tidigare coach-kommentarer",
    "Undvik att upprepa samma poäng som i tidigare kommentarer: bygg vidare på dem och referera bara kort vid behov.",
  ];
  items.forEach((item, index) => {
    const label = index === items.length - 1 ? "Senast" : "Tidigare";
    lines.push(`${label}: "${item}"`);
  });
  return lines;
}

const HINT_RETRY_SUFFIX = {
  1: [
    "",
    "VIKTIGT: ditt förra svar avvisades eftersom det nämnde en pjäs, en ruta eller ett drag. Ge ledtråden igen – helt utan pjäser, rutor och drag.",
  ],
  2: [
    "",
    "VIKTIGT: ditt förra svar avvisades eftersom det avslöjade hela draget. Ge ledtråden igen utan att nämna något specifikt drag eller någon målruta.",
  ],
};

const SQUARE_RE = /[a-h][1-8]/;
const CASTLE_RE = /O-O/;

// REQ: coach_hint - the server-side answer check. Level 1 must name no
// square (which also covers pawn moves) and no castling. Level 2 must
// not name the best move's target square or its SAN in Swedish or
// English spelling; anything else with squares, like another capture,
// is the concrete hint level 2 is for.
function hintAnswerLeaks(answer, hintLevel, bestMove) {
  const text = typeof answer === "string" ? answer : "";
  if (hintLevel !== 2) return SQUARE_RE.test(text) || CASTLE_RE.test(text);
  if (CASTLE_RE.test(text)) return true;
  if (bestMove !== null && bestMove !== undefined) {
    const sans = new Set(
      [bestMove.san, swedishSan(bestMove.san)].map((san) => String(san).replace(/[+#?!]+$/, "")),
    );
    const tokens = text.split(/[^A-Za-zÅÄÖåäö0-9+#-]+/).map((token) => token.replace(/[+#?!.,;:]+$/, ""));
    if (tokens.some((token) => sans.has(token))) return true;
    if (bestMove.to !== null && bestMove.to !== undefined) {
      const squares = text.match(/[a-h][1-8]/g) ?? [];
      if (squares.includes(bestMove.to)) return true;
    }
  }
  return false;
}

// REQ: coach_feedback - instructions for the post-move feedback. The
// facts below them describe ONLY the position before the player's move,
// the move itself, and the opponent's reply: nothing about the current
// position may reach the prompt (see filterFeedbackFacts), and the
// instruction repeats the ban so a future facts change stays caught.
const INSTRUCTIONS_FEEDBACK = [
  "Du är en schacklärare som ger återkoppling efter ett drag. Spelaren har just spelat, motståndaren har svarat, och det är spelarens tur igen.",
  "Underlaget nedan beskriver BARA ställningen före spelarens drag, själva draget och motståndarens svar. Det innehåller ingenting om den aktuella ställningen: inga bästa drag, inga hot, inga lönsamma slag och ingen bedömning av läget nu. Hitta inte på något om den aktuella ställningen.",
  "",
  "Så här svarar du:",
  "- Svara på svenska, i 1–3 korta meningar, direkt till spelaren (du).",
  "- Använd svensk notation: S för springare, L för löpare, T för torn, D för dam, K för kung; rutor som e4 står oförändrade.",
  "- Kommentera bara draget som redan är spelat: hur bra det var jämfört med motorns förstaval, vad det lämnade hängande eller sämre skyddat, vad det tillät motståndaren och om svaret utnyttjade det.",
  "- Spelarens bättre alternativ i ställningen FÖRE draget får nämnas, för det är historia.",
  "- Nämn aldrig något om nästa drag: inga förslag, antydningar, bästa drag, hot att spela eller mattbilder i den aktuella ställningen.",
  "- Anpassa förklaringen efter spelarens rating i Spelarprofilen. Nämn en svaghet bara om draget passar mönstret.",
  "- Nämn inte siffervärderingar, FEN, motornamn eller motortermer. Avslöja aldrig att du är en språkmodell.",
];

// REQ: coach_game - instructions for the first coach step: the mission
// with freedom. The coach teaches freely after the student's move and
// before its own reply, as a natural monolog in two steps. No fixed
// phrase and no fixed closing question: formulation and pedagogy are
// free. Hard frames stay: Swedish with S/L/T/D/K, no coming reply
// revealed, no current-position facts.
const COACH_FIRST_INSTRUCTIONS = [
  "Du är en schackcoach mitt i ett träningsparti. Eleven har just spelat, du har ännu inte valt ditt svarsdrag.",
  "Ditt uppdrag: undervisa fritt efter elevens drag och före ditt eget, som en naturlig monolog i två steg. Det här är steg 1: kommentera elevens drag som coachen (jag) direkt till spelaren (du), med frihet i formulering och pedagogik.",
  "Underlaget nedan beskriver BARA ställningen före elevens drag och själva draget: inga bästa drag för fortsättningen, inga hot eller lönsamma slag i den aktuella ställningen. Hitta inte på något om läget nu och avslöja inget kommande svarsdrag.",
  "",
  "Så här svarar du:",
  "- Svara på svenska, kort, direkt till spelaren (du) som coachen (jag).",
  "- Använd svensk notation: S för springare, L för löpare, T för torn, D för dam, K för kung; rutor som e4 står oförändrade.",
  "- Undervisa fritt om det spelade draget: vad det gör, vad det tillåter och vilken idé som är värd att ta med. Ingen fast fras och ingen fast avslutande fråga krävs.",
  "- Spelarens bättre alternativ i ställningen FÖRE draget får nämnas bara om det hjälper lärandet, för det är historia.",
  "- Anpassa förklaringen efter spelarens rating i Spelarprofilen.",
  "- Nämn inte siffervärderingar, FEN, motornamn eller motortermer. Avslöja aldrig att du är en språkmodell.",
];

// REQ: coach_feedback - the profile snippet for feedback: rating plus
// weak skills with enough data (at least 10 occasions, the same floor
// the profile page and the coach's strength/weakness lines use). Never
// occasion notes: those describe the live position, which the feedback
// prompt must not see.
function feedbackProfileLines(profile, attributable) {
  if (attributable !== true) {
    return ["- Parti mellan två spelare: koppla inte draget till profilen."];
  }
  if (profile === null || profile === undefined || typeof profile.cleanMoves !== "number") {
    return ["- Ingen profil ännu."];
  }
  const lines = [`- Spelade rena drag: ${profile.cleanMoves}.`];
  const rating = profile.ratingEstimate;
  if (rating !== null && rating !== undefined && rating.rating !== null && rating.rating !== undefined) {
    lines.push(`- Rating: ~${rating.rating} (±${rating.uncertainty}, ${rating.moves} drag).`);
  } else {
    lines.push("- Rating: För lite data ännu.");
  }
  const weak = PROFILE_SKILL_ORDER.map((key) => ({
    name: PROFILE_SKILL_NAMES[key],
    ...(profile.skills?.[key] ?? {}),
  })).filter((skill) => (skill.occasions ?? 0) >= 10 && (skill.recentRate ?? skill.rate ?? 1) < 0.5);
  if (weak.length === 0) {
    lines.push("- Inga tydliga svagheter med tillräckligt med data.");
  } else {
    for (const skill of weak) {
      const rate = skill.recentRate ?? skill.rate ?? 0;
      const n = skill.recentN ?? skill.occasions ?? 0;
      const misses = n - Math.round(rate * n);
      lines.push(`- Svaghet: ${skill.name} – missar i ${misses} av ${n} fall den senaste tiden.`);
    }
  }
  return lines;
}

// REQ: coach_feedback - the opponent's reply in words: who replied, the
// move, what it won, and whether it exploited what the player's move
// allowed. All of it is history, never the current position.
function replyLines(reply, input, pieces) {
  if (reply === null || reply === undefined) return ["- Motståndaren har inte svarat ännu."];
  const lines = [`- ${sideLabel(reply.mover, input)} svarade ${formatMove(reply, pieces)}.`];
  if (reply.gained > 0) lines.push(`- Svaret vann material (ungefär ${unitsText(reply.gained)}).`);
  if (reply.exploited === true) {
    const what =
      reply.exploitedPiece !== null && reply.exploitedPiece !== undefined
        ? `${pieceSv(reply.exploitedPiece.type)} på ${reply.exploitedSquare}`
        : `${reply.exploitedSquare ?? ""}`.trim();
    lines.push(`- Svaret utnyttjade ditt drag: slog ${what}.`);
  }
  return lines;
}

// REQ: opening_knowledge - the commented move as an opening occasion:
// the family, whether it stayed on the book, and the engine-judged
// quality of a deviation, so the coach praises good deviations instead
// of only correcting them. History facts only, like the rest.
function openingKnowledgeLines(knowledge) {
  if (knowledge === null || knowledge === undefined) return [];
  const lines = [
    "",
    "# Öppningskunskap",
    `- Öppningsfamilj: ${knowledge.familyName}.`,
    `- Följde boken: ${knowledge.bookHit === true ? "ja" : "nej"}.`,
  ];
  if (knowledge.bookHit !== true && typeof knowledge.lossCp === "number") {
    const quality = knowledge.verdict === "bra" ? "bra" : "svag";
    lines.push(
      `- Avvikelsen var ${quality} enligt motorn (förlust cirka ${Math.round(knowledge.lossCp)} centipawns).`,
    );
  }
  return lines;
}

// REQ: coach_feedback - the full feedback prompt: instructions, the
// player, the weak-skill profile snippet, the player's last move with
// its verdict and consequences, and the opponent's reply. The before-move
// FEN grounds the squares; history and the better pre-move alternative
// are history and may be named. No current-position facts by
// construction: input has no fields for them.
// REQ: coach_game - with coachFirst the same facts use the coach mission
// instead: the coach's own ongoing thought after the student's move and
// before its own reply. The pending reply section is omitted (never a
// third-person "has not replied yet"), so step 1 reads as the start of
// the monolog that step 2 continues.
function buildFeedbackPrompt(input, opts = null) {
  const coachFirst = opts?.coachFirst === true || input?.coachFirst === true;
  const pieces = fenPieces(input.fenBefore);
  const replySection =
    coachFirst && (input.reply === null || input.reply === undefined)
      ? []
      : ["", "# Motståndarens svar", ...replyLines(input.reply, input, pieces)];
  const lines = [
    ...(coachFirst ? COACH_FIRST_INSTRUCTIONS : INSTRUCTIONS_FEEDBACK),
    "",
    "# Spelaren",
    playerText(input),
    "",
    "# Spelarprofil",
    ...feedbackProfileLines(input.profile, input.mode === "vs-computer" || input.mode === undefined),
    // REQ: opening_names - feedback names only the opening before the
    // player's move (history): the current name would hint at next moves
    // and is banned from this prompt like every other current fact.
    ...openingLines("Före draget", input.openingBefore),
    ...openingKnowledgeLines(input.openingKnowledge),
    "",
    "# Ditt senaste drag",
    `Ställning före draget (FEN): ${input.fenBefore}`,
    `Drag spelade: ${historyText(input.history, pieces)}`,
    ...lastMoveLines(input.move, pieces, input),
    ...replySection,
    // REQ: coach_history - the quoted history closes the prompt, quoted
    // and apart from the position facts so the model never mistakes old
    // text for the current position.
    ...historySection(input.coachHistory),
  ];
  return lines.join("\n");
}

// REQ: coach_feedback - the server-side leak guard for the current
// position. Consequence squares of the player's move that are still
// "hot" now (a winning capture, a threat, or a hanging piece for the
// player, or a live mate threat from the opponent) are dropped before
// the prompt is built: naming them would hint at the next move. Only
// settled consequences (exploited or resolved by the reply) reach the
// model. The verdict and the better pre-move alternative always pass.
function filterFeedbackFacts(move, current) {
  const forbidden = new Set([
    ...(current.chanceSquares ?? []),
    ...(current.oppThreatSquares ?? []),
    ...(current.hangingSquares ?? []),
  ]);
  const hit = (square) => square !== null && square !== undefined && forbidden.has(square);
  const captures = (move.allowed?.captures ?? []).filter((capture) => !hit(capture.to));
  const mateIn1 = current.oppMateNow === true ? [] : [...(move.allowed?.mateIn1 ?? [])];
  const mateIn2 = current.oppMateNow === true ? [] : [...(move.allowed?.mateIn2 ?? [])];
  return {
    ...move,
    leftHanging: (move.leftHanging ?? []).filter((square) => !hit(square)),
    lessDefended: (move.lessDefended ?? []).filter((square) => !hit(square)),
    createsPins: (move.createsPins ?? []).filter(
      (pin) => !hit(pin.pinned) && !hit(pin.pinner) && !hit(pin.target),
    ),
    allowed: { captures, mateIn1, mateIn2 },
  };
}

function profileKeyOf(profile) {
  if (profile === null || profile === undefined) return null;
  return {
    rating: profile.ratingEstimate?.rating ?? null,
    moves: profile.cleanMoves,
    skills: Object.fromEntries(
      PROFILE_SKILL_ORDER.map((key) => {
        const skill = profile.skills?.[key] ?? {};
        return [
          key,
          [
            skill.occasions ?? 0,
            skill.successes ?? 0,
            skill.recentN ?? 0,
            Math.round((skill.recentRate ?? 0) * 10000) / 10000,
          ],
        ];
      }),
    ),
  };
}

// REQ: coach_feedback - the feedback cache key: the post-reply position
// plus the two moves, history, level and profile. The kind tag keeps it
// apart from hint and coach answers.
function feedbackKeyOf(input, providerName) {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        kind: "feedback",
        coachFirst: input?.coachFirst === true,
        fen: input.fenNow,
        history: input.history,
        move: input.move?.san,
        reply: input.reply?.san,
        // REQ: opening_names - the toggle changes the prompt, so on and
        // off never share a cache entry.
        openingBefore: input.openingBefore ?? null,
        // REQ: opening_knowledge - the occasion changes the prompt, so
        // different families and fidelities never share a cache entry.
        openingKnowledge: input.openingKnowledge ?? null,
        level: input.level,
        maiaRating: input.maiaRating,
        humanColor: input.humanColor,
        opponent: input.opponent,
        mode: input.mode,
        profile: profileKeyOf(input.profile),
        // REQ: coach_history - the same position with different history
        // must not share an answer.
        coachHistory: (Array.isArray(input.coachHistory) ? input.coachHistory : []).slice(-MAX_HISTORY_ITEMS),
        provider: providerName,
      }),
    )
    .digest("hex");
}

async function appendLog(logPath, entry) {
  await fs.promises.mkdir(path.dirname(logPath), { recursive: true });
  await fs.promises.appendFile(logPath, `${JSON.stringify(entry)}\n`, "utf8");
}

function createCoach({ provider = null, logPath = null } = {}) {
  const resolvedProvider = provider ?? createProvider();
  const cache = new Map();
  const resolvedLogPath = () => logPath ?? defaultLogPath();

  // One cache plus one log shape for every kind: the key always carries
  // the kind, and every log post names it, so feedback and hint answers
  // never share entries.
  async function runKind(kind, input, key, prompt, logFen) {
    const started = Date.now();
    const providerName = resolvedProvider.name;
    const cached = cache.get(key);
    if (cached !== undefined) {
      // REQ: coach_prompt_safety - the prompt never leaves the server in
      // production, even on a cache hit.
      const hit = { ...cached, debug: publicDebug({ ...cached.debug, cached: true }) };
      await appendLog(resolvedLogPath(), {
        ts: new Date().toISOString(),
        kind,
        sessionId: input.sessionId,
        fen: logFen,
        moves: input.history.length,
        aiLevel: input.level,
        humanColor: input.humanColor,
        provider: providerName,
        cached: true,
        latencyMs: Date.now() - started,
        prompt: cached.debug.prompt,
        answer: cached.debug.answer,
      });
      return hit;
    }
    // REQ: coach_prompt_safety - the raw model text is sanitized before
    // it is cached, logged, or returned.
    const answer = sanitizeAnswer(swedishFreeText(await resolvedProvider.complete(prompt)));
    const result = {
      // REQ: coach_game - free-text Swedish notation even when the model
      // answers with English piece letters.
      text: answer,
      fake: providerName === "fake",
      debug: publicDebug({ prompt, answer, provider: providerName, cached: false }),
    };
    if (cache.size >= 200) cache.clear();
    cache.set(key, result);
    await appendLog(resolvedLogPath(), {
      ts: new Date().toISOString(),
      kind,
      sessionId: input.sessionId,
      fen: logFen,
      moves: input.history.length,
      aiLevel: input.level,
      humanColor: input.humanColor,
      provider: providerName,
      cached: false,
      latencyMs: Date.now() - started,
      prompt,
      answer,
    });
    return result;
  }

  // REQ: coach_feedback - feedback answers share the cache and log shape
  // with their own kind tag, so they never collide with hint answers.
  // REQ: coach_game - the coach-first flag rides the input into the
  // prompt and the cache key, so coach and ordinary feedback never
  // share entries.
  async function feedback(input) {
    const providerName = resolvedProvider.name;
    return runKind(
      "feedback",
      input,
      feedbackKeyOf(input, providerName),
      buildFeedbackPrompt(input, { coachFirst: input?.coachFirst === true }),
      input.fenNow,
    );
  }

  // REQ: coach_hint - hint answers share the cache and log shape with
  // their own kind tag plus the hint level, so level 1 and 2 never share
  // entries with each other or with feedback answers. Rejected answers
  // are never cached and never shown: a rejection retries once with a
  // sharpened instruction, and a second rejection falls back to a fixed
  // general text for the level.
  async function hint(input, hintLevel) {
    const level = hintLevel === 2 ? 2 : 1;
    const providerName = resolvedProvider.name;
    const started = Date.now();
    const key = crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          kind: "hint",
          fen: input.fen,
          history: input.history,
          level: input.level,
          // REQ: opening_names - the toggle changes the prompt, so on and
          // off never share a cache entry.
          opening: input.opening ?? null,
          maiaRating: input.maiaRating,
          humanColor: input.humanColor,
          opponent: input.opponent,
          mode: input.mode,
          hintLevel: level,
          score: input.stockfish?.score,
          best: input.bestMove,
          profile: profileKeyOf(input.profile),
          provider: providerName,
        }),
      )
      .digest("hex");
    const cached = cache.get(key);
    if (cached !== undefined) {
      // REQ: coach_prompt_safety - the prompt never leaves the server in
      // production, even on a cache hit.
      const hit = { ...cached, debug: publicDebug({ ...cached.debug, cached: true }) };
      await appendLog(resolvedLogPath(), {
        ts: new Date().toISOString(),
        kind: "hint",
        hintLevel: level,
        sessionId: input.sessionId,
        fen: input.fen,
        moves: input.history.length,
        aiLevel: input.level,
        humanColor: input.humanColor,
        provider: providerName,
        cached: true,
        attempts: 0,
        latencyMs: Date.now() - started,
        prompt: hit.debug.prompt,
        answer: hit.debug.answer,
      });
      return hit;
    }
    const prompt = buildHintPrompt(input, level);
    // REQ: coach_prompt_safety - every model attempt is sanitized before
    // the leak check, so markup cannot smuggle squares past it.
    let answer = sanitizeAnswer(await resolvedProvider.complete(prompt));
    let usedPrompt = prompt;
    let attempts = 1;
    if (hintAnswerLeaks(answer, level, input.bestMove)) {
      usedPrompt = buildHintPrompt(input, level, HINT_RETRY_SUFFIX[level]);
      answer = sanitizeAnswer(await resolvedProvider.complete(usedPrompt));
      attempts = 2;
    }
    const accepted = !hintAnswerLeaks(answer, level, input.bestMove);
    const text = accepted ? answer : HINT_FALLBACK[level];
    const result = {
      text,
      fake: providerName === "fake",
      debug: publicDebug({ prompt: usedPrompt, answer: text, provider: providerName, cached: false }),
    };
    if (accepted) {
      if (cache.size >= 200) cache.clear();
      cache.set(key, result);
    }
    await appendLog(resolvedLogPath(), {
      ts: new Date().toISOString(),
      kind: "hint",
      hintLevel: level,
      sessionId: input.sessionId,
      fen: input.fen,
      moves: input.history.length,
      aiLevel: input.level,
      humanColor: input.humanColor,
      provider: providerName,
      cached: false,
      attempts,
      accepted,
      latencyMs: Date.now() - started,
      prompt: usedPrompt,
      answer: text,
    });
    return result;
  }

  // REQ: coach_game - the training game setup: the model picks the
  // human's color, the training opening and the learning focus from the
  // profile, within the adaptive level. Throws when the answer does not
  // match the JSON contract so the caller can fall back to safe defaults.
  async function setup(input) {
    const started = Date.now();
    const providerName = resolvedProvider.name;
    const prompt = buildSetupPrompt(input);
    const answer = await resolvedProvider.complete(prompt);
    const parsed = parseSetupAnswer(answer, input.candidates);
    if (parsed === null) throw new Error("coach setup answer did not match the JSON contract");
    const result = {
      ...parsed,
      fake: providerName === "fake",
      // REQ: coach_prompt_safety - the prompt never leaves the server in
      // production.
      debug: publicDebug({ prompt, answer, provider: providerName, cached: false }),
    };
    await appendLog(resolvedLogPath(), {
      ts: new Date().toISOString(),
      kind: "setup",
      sessionId: input.sessionId,
      moves: 0,
      aiLevel: input.level,
      humanColor: result.humanColor,
      provider: providerName,
      cached: false,
      latencyMs: Date.now() - started,
      prompt,
      answer,
    });
    return result;
  }

  // REQ: coach_game - the coach's reply: the model picks one engine or
  // book candidate plus a comment, a watch-hint and board layers. Throws
  // when the answer does not match the contract so the caller blocks the
  // reply instead of moving.
  async function chooseMove(input) {
    const started = Date.now();
    const providerName = resolvedProvider.name;
    const prompt = buildMovePrompt(input);
    const answer = await resolvedProvider.complete(prompt);
    const parsed = parseMoveAnswer(answer, input.candidates);
    if (parsed === null) throw new Error("coach move answer did not match the JSON contract");
    const result = {
      ...parsed,
      // REQ: coach_game - free-text Swedish notation for the coach's own
      // comment and watch-hint.
      comment: swedishFreeText(parsed.comment),
      watch: swedishFreeText(parsed.watch),
      fake: providerName === "fake",
      // REQ: coach_prompt_safety - the prompt never leaves the server in
      // production.
      debug: publicDebug({ prompt, answer, provider: providerName, cached: false }),
    };
    await appendLog(resolvedLogPath(), {
      ts: new Date().toISOString(),
      kind: "move",
      sessionId: input.sessionId,
      fen: input.fen,
      moves: input.history.length,
      aiLevel: input.level,
      humanColor: input.humanColor,
      provider: providerName,
      cached: false,
      latencyMs: Date.now() - started,
      prompt,
      answer,
    });
    return result;
  }

  return {
    feedback,
    hint,
    setup,
    chooseMove,
    buildCoachPrompt,
    buildFeedbackPrompt,
    buildHintPrompt,
    filterFeedbackFacts,
  };
}

// REQ: coach_game - the board layers the coach may light automatically
// with its comments. The whole-board control tints (hints/control) are
// never lit by the coach, so they are not offered and are always
// dropped. Unknown names from the model are dropped too.
const COACH_LAYERS = ["pins", "hanging", "threats", "overload"];

// REQ: coach_game - the setup prompt for the model: the profile rating
// and clean moves, the candidate opening lines to choose from, and the
// JSON contract (humanColor, lineKey, focus).
function buildSetupPrompt(input) {
  const profile = input.profile ?? null;
  const rating = profile?.ratingEstimate?.rating ?? null;
  const moves = typeof profile?.cleanMoves === "number" ? profile.cleanMoves : 0;
  const candidates = input.candidates ?? [];
  const lines = [
    "Du är en schackcoach som startar ett träningsparti. Spelaren tränar mot dig: du väljer färg, öppning och lärandefokus efter vad spelaren behöver träna.",
    "Anpassa valet efter spelarens rating i Spelarprofilen. Utan rating väljer du en lugn standardöppning.",
    "",
    "# Spelarprofil",
    rating === null || rating === undefined
      ? "- Rating: För lite data ännu."
      : `- Rating: ~${rating}.`,
    `- Rena drag: ${moves}.`,
    "",
    "# Öppningskandidater",
  ];
  if (candidates.length === 0) {
    lines.push("- inga kandidatlinjer (börja från standardställningen).");
  } else {
    for (const candidate of candidates) {
      lines.push(`- ${candidate.lineKey}: ${candidate.familyName}.`);
    }
  }
  lines.push(
    "",
    "# Svar",
    'Svara med exakt JSON och ingenting annat: {"humanColor": "white" eller "black", "lineKey": en av kandidatlinjerna ovan eller null för standardställning, "focus": "kort lärandefokus, till exempel Se matt"}.',
  );
  return lines.join("\n");
}

// REQ: coach_game - strict parsing of the setup answer: the color must be
// white or black, the line one of the candidates (missing or null means
// the standard position), and the focus a string (missing means none).
// Anything else is null so the caller blocks the mode.
function parseSetupAnswer(answer, candidates) {
  if (typeof answer !== "string" || answer.length === 0) return null;
  let data;
  try {
    data = JSON.parse(answer);
  } catch {
    return null;
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
  if (data.humanColor !== "white" && data.humanColor !== "black") return null;
  const keys = new Set((candidates ?? []).map((candidate) => candidate.lineKey));
  let lineKey = null;
  if (data.lineKey !== undefined && data.lineKey !== null) {
    if (typeof data.lineKey !== "string" || !keys.has(data.lineKey)) return null;
    lineKey = data.lineKey;
  }
  const focus = data.focus === undefined || data.focus === null ? "" : data.focus;
  if (typeof focus !== "string") return null;
  // REQ: coach_prompt_safety - the free-text focus is model output and
  // passes the same strict character rules as every other answer.
  return { humanColor: data.humanColor, lineKey, focus: sanitizeAnswer(focus) };
}

// REQ: coach_game - the move prompt for the model: the position, the
// game so far, the candidate engine or book moves on the player's level,
// and the JSON contract (from, to, comment, watch, layers). The coach
// speaks as the opponent in first person to the player (jag = coach,
// du = player).
function buildMovePrompt(input) {
  const candidates = input.candidates ?? [];
  const history = (input.history ?? [])
    .map((entry) => (typeof entry === "string" ? entry : entry.san))
    .filter((san) => typeof san === "string" && san.length > 0);
  const lines = [
    "Du är en schackcoach och motståndare mitt i ett träningsparti. Välj det drag som spelaren behöver möta för att lära sig, på spelarens nivå, och spela det som motståndare.",
    "Ditt uppdrag: undervisa fritt efter spelarens drag och före ditt eget, som en naturlig monolog i två steg. Steg 1 (kommentaren om spelarens drag) står redan på skärmen och skrivs aldrig om; det här är steg 2 som fortsätter samma monolog med frihet i formulering och pedagogik.",
    "Kommentera ditt eget drag i jag-form direkt till spelaren (du): vad JAG spelade och varför, till exempel Jag spelade e5 för att ta plats i centrum, se upp för d4. Spelaren är alltid du för dig.",
    "Svara på svenska med svensk notation (S för springare, L för löpare, T för torn, D för dam, K för kung; rutor som e4 oförändrade).",
    "Brädlager (pins, hanging, threats, overload) är dina fria undervisningsmedel: tänd lager bara när du bedömer att det hjälper spelaren att se det du kommenterar, annars lämna listan tom. Tänd aldrig hints eller control: ingen helbrädesfärgning med siffror.",

    "",
    "# Ställningen",
    `Ställning (FEN): ${input.fen}`,
    `Drag spelade: ${history.length === 0 ? "inga ännu" : history.join(" ")}`,
    `Spelarens färg: ${input.humanColor === "black" ? "svart" : "vit"}. Spelarens nivå: ${LEVEL_SV[input.level] ?? "medel"}.`,
    "",
    "# Kandidatdrag",
  ];
  if (candidates.length === 0) {
    lines.push("- inga kandidater.");
  } else {
    for (const candidate of candidates) {
      const san = candidate.san ? ` (${candidate.san})` : "";
      lines.push(`- ${candidate.from}→${candidate.to}${san}`);
    }
  }
  // REQ: coach_history - step 2 continues the step 1 monolog, so it
  // sees the same quoted history (including the step 1 text at this
  // position). It sits before the JSON contract, which stays last.
  lines.push(...historySection(input.coachHistory));
  lines.push(
    "",
    "# Svar",
    'Svara med exakt JSON och ingenting annat: {"from": "från-ruta, till exempel e7", "to": "till-ruta, till exempel e5", "comment": "kort kommentar i jag-form om ditt eget drag, till exempel Jag spelade e5 för att ta plats i centrum", "watch": "vad du (spelaren) bör se upp för härnäst", "layers": ["valfria brädlager av pins, hanging, threats, overload"]}.',
  );
  return lines.join("\n");
}

// REQ: coach_game - strict parsing of the move answer: from/to must name
// one of the candidates, the comment and watch are strings (missing
// means none), and unknown layers are dropped. Anything else is null so
// the caller blocks the reply instead of moving.
function parseMoveAnswer(answer, candidates) {
  if (typeof answer !== "string" || answer.length === 0) return null;
  let data;
  try {
    data = JSON.parse(answer);
  } catch {
    return null;
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
  if (typeof data.from !== "string" || typeof data.to !== "string") return null;
  const match = (candidates ?? []).find(
    (candidate) => candidate.from === data.from && candidate.to === data.to,
  );
  if (match === undefined) return null;
  const comment = data.comment === undefined || data.comment === null ? "" : data.comment;
  const watch = data.watch === undefined || data.watch === null ? "" : data.watch;
  if (typeof comment !== "string" || typeof watch !== "string") return null;
  const layers = Array.isArray(data.layers)
    ? data.layers.filter((layer) => COACH_LAYERS.includes(layer))
    : [];
  // REQ: coach_prompt_safety - comment and watch are model output and
  // pass the same strict character rules as every other answer.
  return { from: data.from, to: data.to, comment: sanitizeAnswer(comment), watch: sanitizeAnswer(watch), layers };
}

// REQ: coach_game - the coach's layer names as board toggles, so the
// server lights the same hints the coach comments on. The whole-board
// control tints stay off: legacy hints/control names map to false.
function coachLayersToToggles(layers) {
  const set = new Set(Array.isArray(layers) ? layers : []);
  return {
    hints: false,
    showPins: set.has("pins"),
    showHanging: set.has("hanging"),
    showThreats: set.has("threats"),
    showOverload: set.has("overload"),
  };
}

// REQ: coach_game - level-adapted opening candidates: beginners meet
// short lines while advanced players may meet long ones. Unknown or
// missing levels fall back to medium. An empty result keeps the
// shortest line so the coach always has a book goal to suggest.
function filterCoachCandidates(candidates, level, rating) {
  const list = Array.isArray(candidates) ? candidates.filter((entry) => entry && typeof entry.lineKey === "string") : [];
  if (list.length === 0) return [];
  const numericLevel = Number(level);
  const numericRating = Number(rating);
  let maxPlies;
  if (Number.isFinite(numericRating)) {
    if (numericRating < 900) maxPlies = 2;
    else if (numericRating < 1200) maxPlies = 4;
    else if (numericRating < 1600) maxPlies = 6;
    else maxPlies = Number.POSITIVE_INFINITY;
  } else if (Number.isFinite(numericLevel)) {
    if (numericLevel <= 1) maxPlies = 2;
    else if (numericLevel === 2) maxPlies = 4;
    else if (numericLevel === 3) maxPlies = 6;
    else maxPlies = Number.POSITIVE_INFINITY;
  } else {
    maxPlies = 6;
  }
  const sansLength = (entry) => (Array.isArray(entry.sans) ? entry.sans.length : String(entry.lineKey).split(" ").filter(Boolean).length);
  const fitting = list.filter((entry) => sansLength(entry) <= maxPlies);
  if (fitting.length > 0) return fitting;
  let shortest = list[0];
  for (const entry of list) {
    if (sansLength(entry) < sansLength(shortest)) shortest = entry;
  }
  return [shortest];
}

module.exports = {
  MAX_HISTORY_ITEMS,
  MAX_HISTORY_CHARS,
  truncateHistoryText,
  historySection,
  sanitizeAnswer,
  safeOpeningName,
  buildCoachPrompt,
  buildFeedbackPrompt,
  buildHintPrompt,
  buildSetupPrompt,
  buildMovePrompt,
  parseSetupAnswer,
  parseMoveAnswer,
  coachLayersToToggles,
  filterCoachCandidates,
  filterFeedbackFacts,
  swedishFreeText,
  createCoach,
  defaultLogPath,
};
