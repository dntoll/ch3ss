// REQ: coach_teacher - the server-side teacher. The prompt is built here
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

// REQ: coach_teacher - the side to move always comes from the FEN.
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

// REQ: coach_teacher - every move reads "Dh7 (dam d3→h7)": Swedish SAN
// with the piece name and squares, never LAN.
function formatMove(move, pieces) {
  if (move === null || move === undefined) return "";
  if (typeof move === "string") return swedishSan(move);
  const san = swedishSan(move.san ?? "");
  if (!move.from || !move.to) return san;
  const piece = move.piece ?? pieces.get(move.from) ?? null;
  const name = piece !== null ? pieceSv(piece.type) : "pjäs";
  return `${san} (${name} ${move.from}→${move.to})`;
}

function joinSv(words) {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} och ${words[words.length - 1]}`;
}

// REQ: coach_teacher - every evaluation from White's perspective, in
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
      const top = recent.analysis?.maia?.probs?.[0];
      const parts = [`efter ${recent.san ? formatMove(recent, pieces) : "start"}`];
      parts.push(`Stockfish: ${evaluationText(score ?? null)}`);
      if (top) parts.push(`Maia: ${formatMove(top, pieces)} (${percent(top.probability)})`);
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
  if (squares.length === 0) return "inga";
  return squares.map((square) => `${describeSquare(pieces, square)} (saknar skydd)`).join(", ");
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

// REQ: coach_teacher - what the best move attacks and protects, with
// piece names: "Dh7 angriper oskyddat torn g8 och bonde g7".
function bestDetailText(detail, pieces) {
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
  return lines;
}

function levelSv(level) {
  return LEVEL_SV[level] ?? "medel";
}

function opponentSv(opponent) {
  return OPPONENT_SV[opponent] ?? OPPONENT_SV.classic;
}

function playerText(input) {
  const color = input.humanColor === "black" ? "svart" : "vit";
  const rating = `Din ungefärliga rating: ${input.maiaRating}.`;
  if (input.mode !== undefined && input.mode !== "vs-computer") {
    return `Du spelar ${color}. ${rating} Parti mellan två spelare (ingen datormotståndare).`;
  }
  return (
    `Du spelar ${color}. ${rating} ` +
    `Motståndare: ${opponentSv(input.opponent)} (svårighetsgrad: ${levelSv(input.level)}).`
  );
}

// REQ: coach_teacher - the full prompt. History, current position with its
// engine analysis and position facts, best move with what it attacks and
// protects, recent positions with theirs, and the player's color, rating
// and opponent in plain text: everything the model needs, nothing the
// client wrote.
function buildCoachPrompt(input) {
  const pieces = fenPieces(input.fen);
  const side = sideToMoveSv(input.fen);
  const lines = [
    "Du är en schacklärare som hjälper en spelare att lära sig schack, inte bara vinna.",
    "Svara på svenska, i 2-3 korta meningar, utan motorjargong.",
    "",
    `Ställning (FEN): ${input.fen}`,
    side === "vit" ? "Vit drar." : "Svart drar.",
    playerText(input),
    `Drag spelade: ${historyText(input.history, pieces)}`,
    `Aktuell Stockfish-utvärdering (ur vits perspektiv): ${evaluationText(input.stockfish?.score ?? null)}.`,
  ];
  const line = (input.bestLine ?? []).map((move) => formatMove(move, pieces)).filter(Boolean);
  if (line.length > 0) {
    lines.push(`Bästa linjen: ${line.join(" ")}.`);
  } else if (input.stockfish?.lines?.[0]?.pv?.length > 0) {
    // Unresolved engine line (should not happen via the session path,
    // which resolves every move before calling): never leak LAN.
    lines.push("Bästa linjen: ingen upplöst linje.");
  }
  lines.push(...bestDetailText(input.bestDetail ?? null, pieces));
  lines.push(
    `Mänskliga drag vid din nivå (Maia, rating ${input.maiaRating}): ${maiaText(input.maia?.probs, pieces)}.`,
    "",
    "Läget just nu:",
    ...factsText(input.facts ?? null, pieces),
    "",
    "Tidigare ställningar:",
    recentText(input.recents, pieces),
    "",
    "Förklara den mest lärorika idén inför nästa drag: vad man ska titta på",
    "(kontroll, hot, kungsäkerhet) och varför. Avslöja aldrig att du är en",
    "språkmodell.",
  );
  return lines.join("\n");
}

function cacheKeyOf(input, providerName) {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        fen: input.fen,
        history: input.history,
        level: input.level,
        maiaRating: input.maiaRating,
        humanColor: input.humanColor,
        opponent: input.opponent,
        mode: input.mode,
        score: input.stockfish?.score,
        best: input.bestMove,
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

  async function advise(input) {
    const started = Date.now();
    const providerName = resolvedProvider.name;
    const key = cacheKeyOf(input, providerName);
    const cached = cache.get(key);
    if (cached !== undefined) {
      const hit = { ...cached, debug: { ...cached.debug, cached: true } };
      await appendLog(resolvedLogPath(), {
        ts: new Date().toISOString(),
        sessionId: input.sessionId,
        fen: input.fen,
        moves: input.history.length,
        aiLevel: input.level,
        humanColor: input.humanColor,
        provider: providerName,
        cached: true,
        latencyMs: Date.now() - started,
        prompt: hit.debug.prompt,
        answer: hit.debug.answer,
      });
      return hit;
    }
    const prompt = buildCoachPrompt(input);
    const answer = await resolvedProvider.complete(prompt);
    const result = {
      text: answer,
      fake: providerName === "fake",
      debug: { prompt, answer, provider: providerName, cached: false },
    };
    if (cache.size >= 200) cache.clear();
    cache.set(key, result);
    await appendLog(resolvedLogPath(), {
      ts: new Date().toISOString(),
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

  return { advise, buildCoachPrompt };
}

module.exports = { buildCoachPrompt, createCoach, defaultLogPath };
