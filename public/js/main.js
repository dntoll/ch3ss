// src/model.ts
var BOARD_SIZE = 8;
var FILES = "abcdefgh";
function isOnBoard(file, row) {
  return file >= 0 && file < BOARD_SIZE && row >= 0 && row < BOARD_SIZE;
}
var ROOK_DIRECTIONS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
];
var BISHOP_DIRECTIONS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1]
];
var QUEEN_DIRECTIONS = [
  ...ROOK_DIRECTIONS,
  ...BISHOP_DIRECTIONS
];
function findKing(board, color) {
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const piece = board[row][file];
      if (piece?.type === "king" && piece.color === color) return { file, row };
    }
  }
  return null;
}
var FEN_PIECES = {
  king: "k",
  queen: "q",
  rook: "r",
  bishop: "b",
  knight: "n",
  pawn: "p"
};
function isCornerRook(board, file, row, color) {
  const piece = isOnBoard(file, row) ? board[row][file] : null;
  return piece?.type === "rook" && piece.color === color;
}
function toFen(board, turn, castlingRights, enPassantTarget) {
  const ranks = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    let rank = "";
    let empty = 0;
    for (let file = 0; file < BOARD_SIZE; file++) {
      const piece = board[row][file];
      if (piece === null) {
        empty += 1;
        continue;
      }
      if (empty > 0) {
        rank += String(empty);
        empty = 0;
      }
      const letter = FEN_PIECES[piece.type];
      rank += piece.color === "white" ? letter.toUpperCase() : letter;
    }
    if (empty > 0) rank += String(empty);
    ranks.push(rank);
  }
  let castling = "";
  if (castlingRights?.whiteKingside && isCornerRook(board, 7, 7, "white")) castling += "K";
  if (castlingRights?.whiteQueenside && isCornerRook(board, 0, 7, "white")) castling += "Q";
  if (castlingRights?.blackKingside && isCornerRook(board, 7, 0, "black")) castling += "k";
  if (castlingRights?.blackQueenside && isCornerRook(board, 0, 0, "black")) castling += "q";
  const forward = turn === "white" ? -1 : 1;
  const capturable = enPassantTarget !== null && enPassantTarget !== void 0 && [-1, 1].some((dx) => {
    const hunter = isOnBoard(enPassantTarget.file + dx, enPassantTarget.row - forward) ? board[enPassantTarget.row - forward][enPassantTarget.file + dx] : null;
    return hunter?.type === "pawn" && hunter.color === turn;
  });
  const target = capturable && enPassantTarget ? `${FILES[enPassantTarget.file]}${BOARD_SIZE - enPassantTarget.row}` : "-";
  return `${ranks.join("/")} ${turn === "white" ? "w" : "b"} ${castling === "" ? "-" : castling} ${target} 0 1`;
}

// src/analysis/squares.ts
function algebraic(file, row) {
  return `${FILES[file]}${8 - row}`;
}
function parseSquare(name) {
  const file = FILES.indexOf(name[0]?.toLowerCase() ?? "");
  const row = 8 - Number(name.slice(1));
  if (!isOnBoard(file, row)) throw new Error(`Invalid square: ${name}`);
  return { file, row };
}

// src/view.ts
function parseSquareName(name) {
  if (name.length !== 2) return null;
  const file = FILES.indexOf(name[0]);
  const row = BOARD_SIZE - Number(name[1]);
  if (!isOnBoard(file, row)) return null;
  return { file, row };
}
var GLYPHS = {
  king: { white: "\u2654", black: "\u265A" },
  queen: { white: "\u2655", black: "\u265B" },
  rook: { white: "\u2656", black: "\u265C" },
  bishop: { white: "\u2657", black: "\u265D" },
  knight: { white: "\u2658", black: "\u265E" },
  pawn: { white: "\u2659", black: "\u265F" }
};
function isLightSquare(file, row) {
  return (file + row) % 2 === 0;
}
function squareName(file, row) {
  return `${FILES[file]}${BOARD_SIZE - row}`;
}
function glyphFor(piece) {
  return GLYPHS[piece.type][piece.color];
}
function labelFor(piece) {
  return `${piece.color} ${piece.type}`;
}
function isSelected(selected, file, row) {
  return selected !== null && selected !== void 0 && selected.file === file && selected.row === row;
}
function isLegalTarget(targets, file, row) {
  return targets?.some((move) => move.file === file && move.row === row) ?? false;
}
function statusText(game) {
  if (game.outcome === "checkmate") {
    const winner = game.winner === "white" ? "White" : "Black";
    return `Checkmate! ${winner} wins.`;
  }
  if (game.outcome === "stalemate") return "Stalemate \u2014 draw.";
  if (game.outcome === "resigned") {
    const winner = game.winner === "white" ? "White" : "Black";
    return `Resigned \u2014 ${winner} wins.`;
  }
  const mover = game.turn === "white" ? "White" : "Black";
  return game.inCheck ? `${mover} to move \u2014 check!` : `${mover} to move.`;
}
function renderStatus(element, text) {
  element.textContent = text;
}
function renderAdaptiveNote(element, text) {
  element.textContent = text ?? "";
}
function renderOpeningName(element, name) {
  element.textContent = name ?? "";
}
function renderResignButton(button, visible, enabled) {
  button.style?.setProperty("display", visible ? "" : "none");
  button.disabled = !enabled;
}
function renderConfirm(dialog, text, state) {
  if (state === null) {
    dialog.style?.setProperty("display", "none");
    return;
  }
  text.textContent = state.text;
  dialog.style?.setProperty("display", "block");
}
function renderVersion(element, version) {
  element.textContent = version === null ? "" : `v ${version}`;
}
var EVAL_GRAPH_HEIGHT = 36;
var EVAL_GRAPH_PLOT_TOP = 3;
var EVAL_GRAPH_PLOT_BOTTOM = 33;
var EVAL_GRAPH_STEP = 10;
var EVAL_GRAPH_DOT_OFFSET = 5;
var EVAL_GRAPH_MAX = 1200;
var EVAL_GRAPH_MIN_DOMAIN = 200;
function renderEvalGraph(element, _doc, points) {
  const scored = points.map((value, index) => ({ value, index })).filter((point) => point.value !== null);
  if (scored.length === 0) {
    element.innerHTML = "";
    return;
  }
  const width = (points.length - 1) * EVAL_GRAPH_STEP + EVAL_GRAPH_DOT_OFFSET * 2;
  const maxAbs = Math.max(...scored.map((point) => Math.abs(point.value)));
  const domain = Math.min(EVAL_GRAPH_MAX, Math.max(EVAL_GRAPH_MIN_DOMAIN, maxAbs));
  const mid = (EVAL_GRAPH_PLOT_TOP + EVAL_GRAPH_PLOT_BOTTOM) / 2;
  const scale = (EVAL_GRAPH_PLOT_BOTTOM - EVAL_GRAPH_PLOT_TOP) / 2 / domain;
  const x = (i) => (i * EVAL_GRAPH_STEP + EVAL_GRAPH_DOT_OFFSET).toFixed(1);
  const y = (value) => (mid - value * scale).toFixed(1);
  let svg = `<svg width="${width}" height="${EVAL_GRAPH_HEIGHT}" viewBox="0 0 ${width} ${EVAL_GRAPH_HEIGHT}" role="img" aria-label="Evaluation graph">`;
  svg += `<rect x="0.5" y="0.5" width="${width - 1}" height="${EVAL_GRAPH_HEIGHT - 1}" fill="none" stroke="#555" stroke-width="1"/>`;
  svg += `<line x1="0" y1="${mid}" x2="${width}" y2="${mid}" stroke="#666" stroke-width="0.5"/>`;
  const runs = [];
  let current = [];
  for (const point of scored) {
    const previous = current.length === 0 ? void 0 : current[current.length - 1];
    if (previous !== void 0 && point.index !== previous.index + 1) {
      runs.push(current);
      current = [];
    }
    current.push(point);
  }
  if (current.length > 0) runs.push(current);
  for (const run of runs) {
    if (run.length < 2) continue;
    svg += `<polyline points="${run.map((point) => `${x(point.index)},${y(point.value)}`).join(" ")}" fill="none" stroke="#f7f7f7" stroke-width="1"/>`;
  }
  for (let i = 1; i < runs.length; i++) {
    const from = runs[i - 1][runs[i - 1].length - 1];
    const to = runs[i][0];
    svg += `<polyline points="${x(from.index)},${y(from.value)} ${x(to.index)},${y(to.value)}" fill="none" stroke="#f7f7f7" stroke-width="1" stroke-dasharray="3 2"/>`;
  }
  for (const point of scored) {
    const last = point.index === scored[scored.length - 1].index;
    svg += `<circle cx="${x(point.index)}" cy="${y(point.value)}" r="${last ? 1.6 : 1.2}" fill="${last ? "#f6c945" : "#f7f7f7"}"/>`;
  }
  svg += "</svg>";
  element.innerHTML = svg;
}
function renderEngineHints(element, doc, hints) {
  element.innerHTML = "";
  const rows = [
    ["engine-hint feedback-hint", hints.feedback ?? null],
    ["engine-hint coach-hint", hints.coach ?? null],
    ["engine-hint stockfish-hint", hints.stockfish],
    ["engine-hint maia-hint", hints.maia]
  ];
  for (const [className, text] of rows) {
    if (text === null) continue;
    const row = doc.createElement("div");
    row.className = text.startsWith("Coachen t\xE4nker") ? `${className} thinking` : className;
    row.textContent = text;
    element.appendChild(row);
  }
}
function renderCapturedRow(doc, side, captured, score) {
  const row = doc.createElement("div");
  row.className = `captured ${side}`;
  const label = doc.createElement("span");
  label.className = "captured-label";
  label.textContent = `${side === "white" ? "White" : "Black"} captured`;
  row.appendChild(label);
  const victimColor = side === "white" ? "black" : "white";
  for (const type of captured) {
    const glyph = doc.createElement("span");
    glyph.className = `piece ${victimColor}`;
    glyph.textContent = glyphFor({ type, color: victimColor });
    glyph.setAttribute("data-piece", `${victimColor}-${type}`);
    glyph.setAttribute("aria-label", `${victimColor} ${type}`);
    row.appendChild(glyph);
  }
  const scoreEl = doc.createElement("span");
  scoreEl.className = "score";
  scoreEl.textContent = String(score);
  row.appendChild(scoreEl);
  return row;
}
function renderCaptured(element, doc, summary) {
  element.innerHTML = "";
  element.appendChild(renderCapturedRow(doc, "white", summary.white, summary.whiteScore));
  element.appendChild(renderCapturedRow(doc, "black", summary.black, summary.blackScore));
  const lead = doc.createElement("div");
  lead.className = "lead";
  lead.textContent = summary.lead > 0 ? `White +${summary.lead}` : summary.lead < 0 ? `Black +${-summary.lead}` : "Even";
  element.appendChild(lead);
}
function renderBoard(board, container2, doc, options) {
  container2.innerHTML = "";
  const kept = container2.className.split(" ").filter((name) => name !== "" && name !== "roomy");
  if (options?.control === null || options?.control === void 0) kept.push("roomy");
  container2.className = kept.join(" ");
  const flipped = options?.orientation === "black";
  const rows = Array.from({ length: BOARD_SIZE }, (_, row) => flipped ? BOARD_SIZE - 1 - row : row);
  const files = Array.from(
    { length: BOARD_SIZE },
    (_, file) => flipped ? BOARD_SIZE - 1 - file : file
  );
  const flights = /* @__PURE__ */ new Map();
  for (const flight of options?.animation ?? []) {
    flights.set(`${flight.toFile},${flight.toRow}`, flight);
  }
  const hanging = new Set(options?.hanging ?? []);
  const overloaded = new Set(options?.overloaded ?? []);
  const diffGain = new Set(options?.diff?.gain ?? []);
  const diffLost = new Set(options?.diff?.lost ?? []);
  const diffThreats = new Set(options?.diff?.threats ?? []);
  const lastMoveSquares = /* @__PURE__ */ new Set();
  for (const move of options?.lastMove ?? []) {
    lastMoveSquares.add(`${move.fromFile},${move.fromRow}`);
    lastMoveSquares.add(`${move.toFile},${move.toRow}`);
  }
  const squareRect = container2.getBoundingClientRect?.();
  const squareWidth = squareRect === void 0 || squareRect === null ? null : squareRect.width / BOARD_SIZE;
  const squareHeight = squareRect === void 0 || squareRect === null ? null : squareRect.height / BOARD_SIZE;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
      const file = files[fileIndex];
      const square = doc.createElement("div");
      const classes = [`square ${isLightSquare(file, row) ? "light" : "dark"}`];
      if (isSelected(options?.selected, file, row)) classes.push("selected");
      if (isLegalTarget(options?.legalTargets, file, row)) classes.push("legal-move");
      if (isSelected(options?.check, file, row)) classes.push("check");
      const name = squareName(file, row);
      if (hanging.has(name)) classes.push("hanging");
      if (overloaded.has(name)) classes.push("overloaded");
      if (diffGain.has(name)) classes.push("diff-gain");
      if (diffLost.has(name)) classes.push("diff-lost");
      if (diffThreats.has(name)) classes.push("diff-threat");
      if (lastMoveSquares.has(`${file},${row}`)) classes.push("last-move");
      const ownControl = options?.control?.own[row]?.[file] ?? 0;
      const enemyControl = options?.control?.enemy[row]?.[file] ?? 0;
      if (ownControl > 0 && enemyControl > 0) {
        classes.push("controls-both");
      } else if (ownControl > 0) {
        classes.push("controls-own");
      } else if (enemyControl > 0) {
        classes.push("controls-enemy");
      }
      square.className = classes.join(" ");
      square.setAttribute("data-square", squareName(file, row));
      if (fileIndex === 0) {
        const rankLabel = doc.createElement("span");
        rankLabel.className = "coordinate rank";
        rankLabel.textContent = String(BOARD_SIZE - row);
        square.appendChild(rankLabel);
      }
      if (rowIndex === rows.length - 1) {
        const fileLabel = doc.createElement("span");
        fileLabel.className = "coordinate file";
        fileLabel.textContent = FILES[file];
        square.appendChild(fileLabel);
      }
      if (ownControl > 0 || enemyControl > 0) {
        const count = doc.createElement("span");
        const both = ownControl > 0 && enemyControl > 0;
        count.className = `control-count ${both ? "both" : ownControl > 0 ? "own" : "enemy"}`;
        count.textContent = `(${ownControl}/${enemyControl})`;
        square.appendChild(count);
      }
      const piece = board[row][file];
      if (piece !== null) {
        const glyph = doc.createElement("span");
        glyph.className = `piece ${piece.color}`;
        glyph.textContent = glyphFor(piece);
        glyph.setAttribute("data-piece", `${piece.color}-${piece.type}`);
        glyph.setAttribute("aria-label", labelFor(piece));
        square.appendChild(glyph);
        const flight = flights.get(`${file},${row}`);
        if (flight !== void 0 && squareWidth !== null && squareHeight !== null) {
          const direction = flipped ? -1 : 1;
          const dx = direction * (flight.fromFile - file) * squareWidth;
          const dy = direction * (flight.fromRow - row) * squareHeight;
          glyph.animate?.(
            [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
            { duration: 180, easing: "ease-out" }
          );
        }
      }
      if (options?.onSquareClick !== void 0) {
        const clickedFile = file;
        const clickedRow = row;
        square.addEventListener("click", () => options.onSquareClick(clickedFile, clickedRow));
      }
      if (options?.onSquareHover !== void 0) {
        const hoveredFile = file;
        const hoveredRow = row;
        square.addEventListener("mouseenter", () => options.onSquareHover(hoveredFile, hoveredRow));
      }
      container2.appendChild(square);
    }
  }
  const arrows = options?.arrows ?? [];
  if (arrows.length > 0) {
    const layer = doc.createElement("div");
    layer.className = "arrow-layer";
    for (const arrow of arrows) {
      const from = parseSquareName(arrow.from);
      const to = parseSquareName(arrow.to);
      if (from === null || to === null) continue;
      const line = doc.createElement("div");
      line.className = `arrow ${arrow.kind}`;
      line.setAttribute("data-from", arrow.from);
      line.setAttribute("data-to", arrow.to);
      const [x1, y1] = centerPercent(from.file, from.row, flipped);
      const [x2, y2] = centerPercent(to.file, to.row, flipped);
      line.style?.setProperty("--x1", `${x1}%`);
      line.style?.setProperty("--y1", `${y1}%`);
      line.style?.setProperty("--len", `${Math.hypot(x2 - x1, y2 - y1)}%`);
      line.style?.setProperty("--angle", `${Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI}deg`);
      layer.appendChild(line);
    }
    container2.appendChild(layer);
  }
}
function centerPercent(file, row, flipped) {
  const displayFile = flipped ? BOARD_SIZE - 1 - file : file;
  const displayRow = flipped ? BOARD_SIZE - 1 - row : row;
  return [(displayFile + 0.5) / BOARD_SIZE * 100, (displayRow + 0.5) / BOARD_SIZE * 100];
}
var PROFILE_SKILLS = {
  pjassakerhet: {
    name: "Pj\xE4ss\xE4kerhet",
    blurb: "St\xE4ller du pj\xE4serna s\xE5 att motst\xE5ndaren inte vinner material p\xE5 dem?"
  },
  se_hot: {
    name: "Se hot",
    blurb: "Ser du n\xE4r motst\xE5ndaren hotar vinna material eller s\xE4tta matt?"
  },
  se_materialvinst: {
    name: "Se materialvinster",
    blurb: "Tar du motst\xE5ndarens h\xE4ngande pj\xE4ser?"
  },
  se_matt: { name: "Se matt", blurb: "Hittar du matt i ett och tv\xE5 drag?" },
  precision: {
    name: "Precision",
    blurb: "Beh\xE5ller dina drag vinstchansen, eller tappar du po\xE4ng i on\xF6dan?"
  }
};
function profileSkillMeta(key) {
  return PROFILE_SKILLS[key] ?? { name: key, blurb: "" };
}
function profilePercent(rate) {
  return rate === null || rate === void 0 ? "\u2013" : `${Math.round(rate * 100)} %`;
}
function adaptiveResultBase(result) {
  if (result === "win") return "vinst";
  if (result === "loss") return "f\xF6rlust";
  if (result === "draw") return "remi";
  return result;
}
function adaptiveResultText(game) {
  const markers = [];
  if (game.reason === "resigned") markers.push("uppgivet");
  else if (game.reason === "abandoned") markers.push("avbrutet");
  if (game.withUndo === true) markers.push("med \xE5ngra");
  const base = adaptiveResultBase(game.result);
  return markers.length === 0 ? base : `${base} (${markers.join(", ")})`;
}
var HISTORY_WIDTH = 600;
var HISTORY_HEIGHT = 240;
var HISTORY_MARGIN_LEFT = 46;
var HISTORY_MARGIN_RIGHT = 46;
var HISTORY_MARGIN_TOP = 12;
var HISTORY_MARGIN_BOTTOM = 26;
var HISTORY_RATING_MIN = 600;
var HISTORY_RATING_MAX = 2600;
var HISTORY_RATING_COLOR = "#f6c945";
var HISTORY_SKILL_COLOR = "#7dd3a8";
var HISTORY_SKILL_COLORS = {
  pjassakerhet: "#6aa8e0",
  se_hot: "#e06c5b",
  se_materialvinst: "#b48ce0",
  se_matt: "#e08cc8",
  precision: "#7dd3a8"
};
var HISTORY_SELECTION_KEY = "chess-profile-history-skills-v1";
function historySkillColor(skillKey) {
  return HISTORY_SKILL_COLORS[skillKey] ?? HISTORY_SKILL_COLOR;
}
function loadHistorySelection(storage, available) {
  if (storage === null || storage === void 0) return [...available];
  let raw;
  try {
    raw = storage.getItem(HISTORY_SELECTION_KEY);
  } catch {
    return [...available];
  }
  if (raw === null) return [...available];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...available];
    return parsed.filter((key) => typeof key === "string" && available.includes(key));
  } catch {
    return [...available];
  }
}
function saveHistorySelection(storage, selected) {
  if (storage === null || storage === void 0) return;
  try {
    storage.setItem(HISTORY_SELECTION_KEY, JSON.stringify(selected));
  } catch {
  }
}
function historyX(index, count) {
  const plotW = HISTORY_WIDTH - HISTORY_MARGIN_LEFT - HISTORY_MARGIN_RIGHT;
  if (count <= 1) return HISTORY_MARGIN_LEFT + plotW / 2;
  return HISTORY_MARGIN_LEFT + index * plotW / (count - 1);
}
function historyRatingY(rating) {
  const plotH = HISTORY_HEIGHT - HISTORY_MARGIN_TOP - HISTORY_MARGIN_BOTTOM;
  const clamped = Math.min(HISTORY_RATING_MAX, Math.max(HISTORY_RATING_MIN, rating));
  return HISTORY_MARGIN_TOP + (1 - (clamped - HISTORY_RATING_MIN) / (HISTORY_RATING_MAX - HISTORY_RATING_MIN)) * plotH;
}
function historySkillY(share) {
  const plotH = HISTORY_HEIGHT - HISTORY_MARGIN_TOP - HISTORY_MARGIN_BOTTOM;
  const clamped = Math.min(1, Math.max(0, share));
  return HISTORY_MARGIN_TOP + (1 - clamped) * plotH;
}
function historyRuns(points, valueOf) {
  const runs = [];
  let current = [];
  points.forEach((point, index) => {
    const value = valueOf(point);
    if (value === null || value === void 0) {
      if (current.length > 0) {
        runs.push(current);
        current = [];
      }
      return;
    }
    current.push({ index, value });
  });
  if (current.length > 0) runs.push(current);
  return runs;
}
function historySvg(points, skillKeys) {
  const count = points.length;
  const fmt = (n) => n.toFixed(1);
  let svg = `<svg width="${HISTORY_WIDTH}" height="${HISTORY_HEIGHT}" viewBox="0 0 ${HISTORY_WIDTH} ${HISTORY_HEIGHT}" role="img" aria-label="F\xF6rm\xE5ga \xF6ver tid" style="max-width: 100%; height: auto;">`;
  svg += `<rect x="0.5" y="0.5" width="${HISTORY_WIDTH - 1}" height="${HISTORY_HEIGHT - 1}" fill="none" stroke="#555" stroke-width="1"/>`;
  for (const rating of [600, 1100, 1600, 2100, 2600]) {
    const y = fmt(historyRatingY(rating));
    svg += `<line x1="${HISTORY_MARGIN_LEFT}" y1="${y}" x2="${HISTORY_WIDTH - HISTORY_MARGIN_RIGHT}" y2="${y}" stroke="#444" stroke-width="0.5"/>`;
    svg += `<text x="${HISTORY_MARGIN_LEFT - 4}" y="${y}" text-anchor="end" dominant-baseline="middle" font-size="10" fill="#bbb">${rating}</text>`;
    const share = (rating - HISTORY_RATING_MIN) / (HISTORY_RATING_MAX - HISTORY_RATING_MIN);
    const pct = Math.round(share * 100);
    const sy = fmt(historySkillY(share));
    svg += `<text x="${HISTORY_WIDTH - HISTORY_MARGIN_RIGHT + 4}" y="${sy}" dominant-baseline="middle" font-size="10" fill="#bbb">${pct} %</text>`;
  }
  const step = Math.max(1, Math.ceil(count / 12));
  points.forEach((point, index) => {
    if (index % step !== 0 && index !== count - 1) return;
    svg += `<text x="${fmt(historyX(index, count))}" y="${HISTORY_HEIGHT - 8}" text-anchor="middle" font-size="10" fill="#bbb">${point.game}</text>`;
  });
  svg += `<text x="${HISTORY_MARGIN_LEFT}" y="${HISTORY_HEIGHT - 8}" font-size="10" fill="#bbb">Parti</text>`;
  const ratingRuns = historyRuns(points, (point) => point.rating);
  for (const run of ratingRuns) {
    if (run.length >= 2) {
      const top = run.map((p) => {
        const point = points[p.index];
        const upper = (point.rating ?? 0) + (point.uncertainty ?? 0);
        return `${fmt(historyX(p.index, count))},${fmt(historyRatingY(upper))}`;
      });
      const bottom = [...run].reverse().map((p) => {
        const point = points[p.index];
        const lower = (point.rating ?? 0) - (point.uncertainty ?? 0);
        return `${fmt(historyX(p.index, count))},${fmt(historyRatingY(lower))}`;
      });
      svg += `<polygon points="${[...top, ...bottom].join(" ")}" fill="${HISTORY_RATING_COLOR}" opacity="0.15"/>`;
      svg += `<polyline points="${run.map((p) => `${fmt(historyX(p.index, count))},${fmt(historyRatingY(p.value))}`).join(" ")}" fill="none" stroke="${HISTORY_RATING_COLOR}" stroke-width="2"/>`;
    }
  }
  const skillRuns = skillKeys.map((skillKey) => ({
    color: historySkillColor(skillKey),
    runs: historyRuns(points, (point) => point.skills[skillKey] ?? null)
  }));
  for (const { color, runs } of skillRuns) {
    for (const run of runs) {
      if (run.length >= 2) {
        svg += `<polyline points="${run.map((p) => `${fmt(historyX(p.index, count))},${fmt(historySkillY(p.value))}`).join(" ")}" fill="none" stroke="${color}" stroke-width="2"/>`;
      }
    }
  }
  for (const run of ratingRuns) {
    for (const p of run) {
      svg += `<circle cx="${fmt(historyX(p.index, count))}" cy="${fmt(historyRatingY(p.value))}" r="2.5" fill="${HISTORY_RATING_COLOR}"/>`;
    }
  }
  for (const { color, runs } of skillRuns) {
    for (const run of runs) {
      for (const p of run) {
        svg += `<circle cx="${fmt(historyX(p.index, count))}" cy="${fmt(historySkillY(p.value))}" r="2" fill="${color}"/>`;
      }
    }
  }
  svg += "</svg>";
  return svg;
}
function renderProfileHistory(container2, doc, history, storage) {
  if (history === null || history === void 0) return;
  const section = doc.createElement("section");
  section.className = "profile-history";
  const heading = doc.createElement("h3");
  heading.textContent = "F\xF6rm\xE5ga \xF6ver tid";
  section.appendChild(heading);
  if (history.points.length === 0) {
    const empty = doc.createElement("p");
    empty.textContent = "Ingen historik \xE4nnu \u2013 spela fler partier mot datorn s\xE5 fylls grafen p\xE5.";
    section.appendChild(empty);
    container2.appendChild(section);
    return;
  }
  const available = [...new Set(history.skillKeys)];
  const body = doc.createElement("div");
  body.className = "profile-history-body";
  const draw = (selected) => {
    body.innerHTML = "";
    const legend = doc.createElement("p");
    legend.className = "profile-history-legend";
    const ratingMark = doc.createElement("span");
    ratingMark.textContent = "\u2014 Rating";
    ratingMark.style?.setProperty("color", HISTORY_RATING_COLOR);
    legend.appendChild(ratingMark);
    for (const key of selected) {
      const skillMark = doc.createElement("span");
      skillMark.textContent = `\u2014 ${profileSkillMeta(key).name}`;
      skillMark.style?.setProperty("color", historySkillColor(key));
      legend.appendChild(skillMark);
    }
    body.appendChild(legend);
    const graph = doc.createElement("div");
    graph.className = "profile-history-graph";
    graph.innerHTML = historySvg(history.points, selected);
    body.appendChild(graph);
    const rated = history.points.some((point) => point.rating !== null);
    const skilled = selected.length === 0 || selected.some((key) => history.points.some((point) => (point.skills[key] ?? null) !== null));
    if (!rated && !skilled) {
      const sparse = doc.createElement("p");
      sparse.textContent = "F\xF6r lite data \xE4nnu \u2013 grafen fylls p\xE5 n\xE4r du spelat fler rena drag.";
      body.appendChild(sparse);
    }
    const caption = doc.createElement("p");
    caption.className = "profile-history-caption";
    caption.textContent = "En punkt per parti (kumulativt). Luckor betyder f\xF6r lite data, inte noll.";
    body.appendChild(caption);
  };
  if (available.length > 0) {
    const picker = doc.createElement("div");
    picker.className = "profile-history-picker";
    const prompt = doc.createElement("span");
    prompt.textContent = "Skills i grafen: ";
    picker.appendChild(prompt);
    const boxes = [];
    const selected = loadHistorySelection(storage, available);
    const selectedSet = new Set(selected);
    for (const key of available) {
      const label = doc.createElement("label");
      const box = doc.createElement("input");
      box.setAttribute("type", "checkbox");
      box.setAttribute("value", key);
      box.checked = selectedSet.has(key);
      const name = doc.createElement("span");
      name.textContent = profileSkillMeta(key).name;
      label.appendChild(box);
      label.appendChild(name);
      picker.appendChild(label);
      boxes.push({ key, box });
    }
    const onChange = () => {
      const next = boxes.filter((entry) => entry.box.checked === true).map((entry) => entry.key);
      saveHistorySelection(storage, next);
      draw(next);
    };
    for (const entry of boxes) {
      entry.box.addEventListener("change", onChange);
    }
    section.appendChild(picker);
  }
  section.appendChild(body);
  draw(loadHistorySelection(storage, available));
  container2.appendChild(section);
}
function renderAdaptiveSection(container2, doc, adaptive) {
  if (adaptive === null) return;
  const section = doc.createElement("section");
  section.className = "profile-adaptive";
  const heading = doc.createElement("h3");
  heading.textContent = "Motst\xE5ndare";
  section.appendChild(heading);
  for (const line of adaptive.explanation) {
    const paragraph = doc.createElement("p");
    paragraph.textContent = line;
    section.appendChild(paragraph);
  }
  for (const game of adaptive.games) {
    const row = doc.createElement("p");
    row.textContent = `Maia ${game.level} \u2013 ${adaptiveResultText(game)}`;
    section.appendChild(row);
  }
  container2.appendChild(section);
}
function renderPracticeNote(element, practice) {
  if (practice === null || practice === void 0) {
    element.textContent = "";
    return;
  }
  if (practice.status === "aborted") {
    element.textContent = "\xD6vningen avbruten.";
    return;
  }
  if (practice.status === "done-complete") {
    element.textContent = `\xD6vning klar: ${practice.familyName} spelad till slutet.`;
    return;
  }
  if (practice.status === "done-deviation") {
    const expected = practice.lastAttempt?.expectedSan ?? null;
    element.textContent = expected === null ? "\xD6vningen avslutad vid avvikelse fr\xE5n boken." : `\xD6vningen avslutad vid avvikelse fr\xE5n boken. R\xE4tt drag var ${expected}.`;
    return;
  }
  const color = practice.playerColor === "black" ? "svart" : "vit";
  let text = `\xD6vning: ${practice.familyName} som ${color} \u2013 drag ${practice.playerPliesDone}/${practice.totalPlayerPlies}.`;
  const attempt = practice.lastAttempt;
  if (attempt !== null && attempt !== void 0) {
    text += attempt.bookHit ? " R\xE4tt \u2013 du f\xF6ljde boken." : ` Avvek fr\xE5n boken${attempt.expectedSan ? ` (r\xE4tt var ${attempt.expectedSan})` : ""}.`;
  }
  element.textContent = text;
}
function openingStatText(stat) {
  if (stat.occasions === 0) return "Inga registrerade drag \xE4nnu.";
  const loss = stat.avgLossCp === null || stat.avgLossCp === void 0 ? "" : ` Snittf\xF6rlust ${stat.avgLossCp} cp.`;
  return `Andel i boken totalt ${profilePercent(stat.bookRate)} (${stat.occasions} tillf\xE4llen). Senaste ${profilePercent(stat.recentBookRate)} (${stat.recentN}).${loss}`;
}
function renderProfileOpenings(container2, doc, openings) {
  if (openings === null || openings === void 0) return;
  const section = doc.createElement("section");
  section.className = "profile-openings";
  const heading = doc.createElement("h3");
  heading.textContent = "\xD6ppningskunskap";
  section.appendChild(heading);
  const kinds = [
    ["Partier", openings.parti],
    ["\xD6vning", openings.ovning]
  ];
  for (const [title, kind] of kinds) {
    const kindHeading = doc.createElement("h4");
    kindHeading.textContent = title;
    section.appendChild(kindHeading);
    const total = doc.createElement("p");
    total.textContent = `Totalt: ${openingStatText(kind.total.all)}`;
    section.appendChild(total);
    if (kind.families.length === 0) {
      const empty = doc.createElement("p");
      empty.textContent = "Inga familjer \xE4nnu.";
      section.appendChild(empty);
      continue;
    }
    for (const family of kind.families) {
      const row = doc.createElement("p");
      row.textContent = `${family.name}: ${openingStatText(family.all)} Vit: ${openingStatText(family.white)} Svart: ${openingStatText(family.black)}`;
      section.appendChild(row);
    }
  }
  container2.appendChild(section);
}
function renderProfile(container2, doc, profile, storage) {
  container2.innerHTML = "";
  const title = doc.createElement("h2");
  title.textContent = "Spelarprofil";
  container2.appendChild(title);
  if (profile === null) {
    const missing = doc.createElement("p");
    missing.textContent = "Kunde inte ladda profilen.";
    container2.appendChild(missing);
    return;
  }
  const summary = doc.createElement("p");
  summary.textContent = `Rena drag: ${profile.cleanMoves}.`;
  container2.appendChild(summary);
  const ratingLine = doc.createElement("p");
  ratingLine.textContent = profile.rating === null || profile.rating === void 0 ? "Rating: F\xF6r lite data \xE4nnu." : `Rating: ~${profile.rating} \xB1${profile.uncertainty} (${profile.ratingMoves} drag).`;
  container2.appendChild(ratingLine);
  renderProfileHistory(container2, doc, profile.history, storage);
  renderAdaptiveSection(container2, doc, profile.adaptive);
  renderProfileOpenings(container2, doc, profile.openings);
  for (const skill of profile.skills) {
    const section = doc.createElement("section");
    section.className = "profile-skill";
    const heading = doc.createElement("h3");
    heading.textContent = skill.name;
    section.appendChild(heading);
    const blurb = doc.createElement("p");
    blurb.className = "profile-blurb";
    blurb.textContent = skill.blurb;
    section.appendChild(blurb);
    if (skill.occasions < 10) {
      const sparse = doc.createElement("p");
      sparse.textContent = `F\xF6r lite data (${skill.occasions} tillf\xE4llen).`;
      section.appendChild(sparse);
    } else {
      const total = doc.createElement("p");
      total.textContent = `Andel totalt: ${profilePercent(skill.rate)} (${skill.occasions} tillf\xE4llen).`;
      section.appendChild(total);
      const recent = doc.createElement("p");
      recent.textContent = `Senaste 50: ${profilePercent(skill.recentRate)} (${skill.recentN}).`;
      section.appendChild(recent);
    }
    container2.appendChild(section);
  }
}

// src/session_client.ts
var SESSION_ID_KEY = "chess-session-id";
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function fetchEngineAnalysis(fetchFn, id, options = {}, base = "") {
  try {
    const response = await fetchFn(`${base}/api/sessions/${id}/engine-analysis`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options)
    });
    if (!response.ok) return null;
    const body = await response.json();
    if (typeof body.fen !== "string") return null;
    return body;
  } catch {
    return null;
  }
}
async function readSession(response) {
  if (!response.ok) return null;
  try {
    const body = await response.json();
    if (typeof body.id !== "string" || typeof body.state !== "object" || body.state === null) {
      return null;
    }
    return {
      id: body.id,
      state: body.state,
      analysis: body.analysis ?? null,
      opening: typeof body.opening === "string" ? body.opening : null
    };
  } catch {
    return null;
  }
}
async function startServerSession(fetchFn, base = "") {
  try {
    return await readSession(await fetchFn(`${base}/api/sessions`, { method: "POST" }));
  } catch {
    return null;
  }
}
async function ensureServerSession(fetchFn, storage, base = "") {
  let stored = null;
  try {
    stored = storage.getItem(SESSION_ID_KEY);
  } catch {
    stored = null;
  }
  if (typeof stored === "string" && UUID_RE.test(stored)) {
    const existing = await fetchSessionState(fetchFn, stored, base);
    if (existing !== null) return existing;
  }
  const created = await startServerSession(fetchFn, base);
  if (created === null) return null;
  try {
    storage.setItem(SESSION_ID_KEY, created.id);
  } catch {
  }
  return created;
}
async function fetchVersion(versionUrl = "/version", fetchFn = fetch) {
  const response = await fetchFn(versionUrl, { cache: "no-store" });
  const data = await response.json();
  return data.version;
}
async function checkForUpdate(currentVersion, getVersion) {
  try {
    const latest = await getVersion();
    return { changed: currentVersion !== null && latest !== currentVersion, latest };
  } catch {
    return { changed: false, latest: null };
  }
}
function watchForUpdates(options) {
  let currentVersion = null;
  let active = true;
  const poll = async () => {
    if (!active) return;
    const { changed, latest } = await checkForUpdate(currentVersion, options.getVersion);
    if (!active) return;
    if (latest !== null) {
      currentVersion = latest;
      options.onVersion?.(latest);
    }
    if (changed) {
      active = false;
      clearInterval(timer);
      options.onNewVersion();
    }
  };
  const timer = setInterval(poll, options.pollIntervalMs);
  return () => {
    active = false;
    clearInterval(timer);
  };
}
async function fetchSessionState(fetchFn, id, base = "") {
  try {
    return await readSession(await fetchFn(`${base}/api/sessions/${id}`));
  } catch {
    return null;
  }
}
async function readJson(fetchFn, url) {
  try {
    const response = await fetchFn(url, { cache: "no-store" });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}
function isRecord(value) {
  return typeof value === "object" && value !== null;
}
async function fetchOpeningFamilies(fetchFn = fetch, base = "") {
  const body = await readJson(fetchFn, `${base}/api/openings/families`);
  if (!Array.isArray(body)) return null;
  const families = [];
  for (const entry of body) {
    if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") return null;
    families.push({ id: entry.id, name: entry.name, lines: typeof entry.lines === "number" ? entry.lines : 0 });
  }
  return families;
}
async function fetchOpeningFamilyDetail(fetchFn, familyId, base = "") {
  const body = await readJson(fetchFn, `${base}/api/openings/lines?family=${encodeURIComponent(familyId)}`);
  if (!isRecord(body) || !isRecord(body.family) || !Array.isArray(body.lines) || !isRecord(body.recommended)) {
    return null;
  }
  if (typeof body.family.id !== "string" || typeof body.family.name !== "string") return null;
  return body;
}
var PROFILE_SKILL_ORDER = ["pjassakerhet", "se_hot", "se_materialvinst", "se_matt", "precision"];
function feedbackTarget(state) {
  const past = state.past;
  if (past.length >= 2 && state.lastMoveSan !== null && state.lastMoveSan !== void 0) {
    const mover = past[past.length - 2].turn;
    if (past[past.length - 1].turn !== mover && state.turn === mover && (state.mode !== "vs-computer" || mover === state.humanColor)) {
      return true;
    }
  }
  return state.status !== "playing" && past.length >= 1 && state.lastMoveSan !== null && state.lastMoveSan !== void 0;
}
function profileHistoryViewOf(payload) {
  const history = payload.history ?? null;
  if (history === null || history === void 0) return null;
  const points = (history.points ?? []).map((point) => ({
    game: point.game,
    moves: point.moves,
    rating: point.rating ?? null,
    uncertainty: point.uncertainty ?? null,
    skills: { ...point.skills ?? {} }
  }));
  const known = PROFILE_SKILL_ORDER.filter(
    (key) => (history.skillKeys ?? PROFILE_SKILL_ORDER).includes(key)
  );
  return { points, skillKeys: known };
}
function openingStatViewOf(value) {
  const empty = {
    occasions: 0,
    bookRate: null,
    recentBookRate: null,
    recentN: 0,
    avgLossCp: null
  };
  if (!isRecord(value)) return empty;
  const rate = (key) => typeof value[key] === "number" ? value[key] : null;
  return {
    occasions: typeof value.occasions === "number" ? value.occasions : 0,
    bookRate: rate("bookRate"),
    recentBookRate: rate("recentBookRate"),
    recentN: typeof value.recentN === "number" ? value.recentN : 0,
    avgLossCp: rate("avgLossCp")
  };
}
function openingSplitViewOf(value) {
  const empty = openingStatViewOf(null);
  if (!isRecord(value)) return { white: empty, black: empty, all: empty };
  return {
    white: openingStatViewOf(value.white),
    black: openingStatViewOf(value.black),
    all: openingStatViewOf(value.all)
  };
}
function openingKindViewOf(value) {
  const emptyTotal = openingSplitViewOf(null);
  if (!isRecord(value)) return { total: emptyTotal, families: [] };
  const families = [];
  if (Array.isArray(value.families)) {
    for (const entry of value.families) {
      if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") continue;
      families.push({ id: entry.id, name: entry.name, ...openingSplitViewOf(entry) });
    }
  }
  return { total: openingSplitViewOf(value.total), families };
}
function profileOpeningsViewOf(payload) {
  const openings = payload.openings ?? null;
  if (!isRecord(openings)) return null;
  return { parti: openingKindViewOf(openings.parti), ovning: openingKindViewOf(openings.ovning) };
}
function profileViewOf(payload) {
  const adaptive = payload.adaptive ?? null;
  return {
    cleanMoves: payload.cleanMoves,
    openings: profileOpeningsViewOf(payload),
    rating: payload.ratingEstimate.rating,
    uncertainty: payload.ratingEstimate.uncertainty,
    ratingMoves: payload.ratingEstimate.moves,
    history: profileHistoryViewOf(payload),
    adaptive: adaptive === null ? null : {
      games: adaptive.games.map((game) => ({
        level: game.level,
        result: game.result,
        reason: game.reason ?? null,
        withUndo: game.withUndo === true
      })),
      explanation: adaptive.explanation,
      tooLittleData: adaptive.tooLittleData
    },
    skills: PROFILE_SKILL_ORDER.map((key) => {
      const meta = profileSkillMeta(key);
      const skill = payload.skills[key];
      return {
        key,
        name: meta.name,
        blurb: meta.blurb,
        occasions: skill?.occasions ?? 0,
        rate: skill?.rate ?? null,
        recentRate: skill?.recentRate ?? null,
        recentN: skill?.recentN ?? 0
      };
    })
  };
}
async function fetchProfilePayload(fetchFn = fetch) {
  try {
    const response = await fetchFn("/api/profile", { cache: "no-store" });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}
async function postSessionAction(fetchFn, id, action, base = "") {
  try {
    return await readSession(
      await fetchFn(`${base}/api/sessions/${id}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action)
      })
    );
  } catch {
    return null;
  }
}

// src/hints/engine_hints.ts
function mateToCp(mate) {
  const sign = mate > 0 ? 1 : mate < 0 ? -1 : 0;
  return sign * (1e5 - 100 * Math.abs(mate));
}
function sideName(turn) {
  return turn === "w" ? "White" : "Black";
}
function otherName(turn) {
  return turn === "w" ? "Black" : "White";
}
function capitalize(word) {
  return word.length === 0 ? word : word[0].toUpperCase() + word.slice(1);
}
function describeEval(score, turn) {
  if (score.mate !== null) {
    return score.mate > 0 ? `${sideName(turn)} mates in ${score.mate}` : `${otherName(turn)} mates in ${-score.mate}`;
  }
  const edge = Math.abs(score.cp);
  const better = score.cp >= 0 ? sideName(turn) : otherName(turn);
  if (edge < 15) return `Level for ${sideName(turn)}`;
  if (edge < 60) return `${better} is slightly better`;
  if (edge < 150) return `${better} is better`;
  if (edge < 300) return `${better} is clearly better`;
  if (edge < 600) return `${better} is winning`;
  return `${better} is completely winning`;
}
function scoreValue(score) {
  return score.mate === null ? score.cp : mateToCp(score.mate);
}
function moveEvalLoss(before, after) {
  if (before === null || after === null) return null;
  return scoreValue(before) + scoreValue(after);
}
function moveVerdict(loss) {
  if (loss === null) return null;
  if (loss <= 5) return "best move";
  if (loss <= 50) return "good move";
  if (loss <= 100) return "inaccuracy";
  if (loss <= 250) return "mistake";
  return "blunder";
}
function maiaFrequencyWord(prob) {
  if (prob >= 0.4) return "most";
  if (prob >= 0.25) return "many";
  if (prob >= 0.1) return "some";
  return "few";
}

// src/engine_client.ts
function snapshotOf(state) {
  return {
    board: state.board,
    turn: state.turn,
    selected: state.selected,
    legalTargets: state.legalTargets,
    enPassantTarget: state.enPassantTarget,
    castlingRights: state.castlingRights,
    status: state.status,
    winner: state.winner,
    inCheck: state.inCheck,
    stockfishHint: state.stockfishHint,
    maiaHint: state.maiaHint,
    hintFen: state.hintFen,
    hintEval: state.hintEval,
    lastMove: state.lastMove,
    lastMoveSan: state.lastMoveSan,
    whiteVerdict: state.whiteVerdict,
    blackVerdict: state.blackVerdict
  };
}
function sanForMove(moves, from, to) {
  return moves.find((move) => move.from === from && move.to === to)?.san ?? null;
}
function markEnginesUnavailable(state) {
  return {
    ...state,
    stockfishHint: state.showStockfishHints && state.stockfishHint === null ? "Stockfish is unavailable right now" : state.stockfishHint,
    maiaHint: state.showMaiaHints && state.maiaHint === null ? "Maia is unavailable right now" : state.maiaHint
  };
}
function placeholderHints(state) {
  return {
    ...state,
    stockfishHint: state.showStockfishHints && state.stockfishHint === null ? "Analyzing\u2026" : state.stockfishHint,
    maiaHint: state.showMaiaHints && state.maiaHint === null ? "Analyzing\u2026" : state.maiaHint
  };
}
function mergeHintAnalysis(state, moves, inputs, maiaRating) {
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  let { stockfishHint, maiaHint, hintEval, whiteVerdict, blackVerdict } = state;
  let fetched = false;
  if (state.showStockfishHints && inputs.stockfish !== null && inputs.stockfish.score !== null) {
    const words = describeEval(inputs.stockfish.score, state.turn === "white" ? "w" : "b");
    const previous = state.hintEval !== null && state.hintEval.fen !== fen ? state.hintEval.score : null;
    const verdict = moveVerdict(moveEvalLoss(previous, inputs.stockfish.score));
    if (verdict !== null && state.lastMoveSan !== null) {
      const mover = state.turn === "white" ? "black" : "white";
      const sentence = `${capitalize(mover)} ${state.lastMoveSan}: ${verdict}`;
      if (mover === "white") whiteVerdict = sentence;
      else blackVerdict = sentence;
    }
    const best = inputs.stockfish.best;
    const bestSan = best === null ? null : sanForMove(moves, best.from, best.to) ?? `${best.from}${best.to}${best.promotion ?? ""}`;
    const parts = [];
    if (whiteVerdict !== null) parts.push(whiteVerdict);
    if (blackVerdict !== null) parts.push(blackVerdict);
    parts.push(words);
    if (bestSan !== null) {
      parts.push(`Best for ${state.turn === "white" ? "White" : "Black"}: ${bestSan}`);
    }
    stockfishHint = parts.join(". ") + ".";
    hintEval = { fen, score: inputs.stockfish.score };
    fetched = true;
  }
  if (state.showMaiaHints && inputs.maia !== null) {
    const top = inputs.maia.probs[0];
    if (top !== void 0) {
      const san = sanForMove(moves, top.from, top.to) ?? top.move;
      const percent = Math.round(top.probability * 100);
      maiaHint = `${capitalize(maiaFrequencyWord(top.probability))} players at ${maiaRating} play ${san} (${percent}%)`;
      fetched = true;
    }
  }
  return { stockfishHint, maiaHint, hintEval, whiteVerdict, blackVerdict, fetched };
}
var EVAL_GRAPH_CLAMP = 1e3;
var EVAL_GRAPH_MATE = 1200;
function graphValueForScore(score, turn) {
  if (score === null) return null;
  if (score.mate !== null) {
    const sign = score.mate > 0 ? 1 : -1;
    return (turn === "white" ? sign : -sign) * EVAL_GRAPH_MATE;
  }
  const value = turn === "white" ? score.cp : -score.cp;
  return Math.min(EVAL_GRAPH_CLAMP, Math.max(-EVAL_GRAPH_CLAMP, value));
}
function evalGraphPoints(state) {
  const perspective = state.mode === "vs-computer" ? state.humanColor : "white";
  const snapshots = [...state.past, snapshotOf(state)];
  return snapshots.map((snapshot) => {
    if (snapshot.hintEval === null) return null;
    const fen = toFen(snapshot.board, snapshot.turn, snapshot.castlingRights, snapshot.enPassantTarget);
    if (snapshot.hintEval.fen !== fen || snapshot.hintEval.score === null) return null;
    const value = graphValueForScore(snapshot.hintEval.score, snapshot.turn);
    if (value === null) return null;
    const oriented = perspective === "white" ? value : -value;
    return oriented === 0 ? 0 : oriented;
  });
}
var EVAL_JOURNAL_KEY = "chess-eval-journal-v1";
var EVAL_JOURNAL_MAX = 200;
function recordEval(journal, fen, score) {
  if (score === null) return;
  if (journal.size >= EVAL_JOURNAL_MAX) {
    const oldest = journal.keys().next();
    if (!oldest.done) journal.delete(oldest.value);
  }
  journal.set(fen, score);
}
function stateWithJournalEvals(state, journal) {
  return {
    ...state,
    past: state.past.map((snapshot) => {
      const fen = toFen(
        snapshot.board,
        snapshot.turn,
        snapshot.castlingRights,
        snapshot.enPassantTarget
      );
      const score = journal.get(fen);
      if (score === void 0) return snapshot;
      return { ...snapshot, hintEval: { fen, score } };
    })
  };
}
function readJournalEntries(storage) {
  let raw;
  try {
    raw = storage.getItem(EVAL_JOURNAL_KEY);
  } catch {
    return [];
  }
  if (raw === null) return [];
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const out = [];
    for (const entry of data) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "object" || entry[1] === null) {
        continue;
      }
      const score = entry[1];
      if (typeof score.cp !== "number") continue;
      if (score.mate !== null && typeof score.mate !== "number") continue;
      out.push([entry[0], { cp: score.cp, mate: score.mate }]);
    }
    return out;
  } catch {
    return [];
  }
}
function loadEvalJournal(storage) {
  if (storage === null || storage === void 0) return /* @__PURE__ */ new Map();
  return new Map(readJournalEntries(storage).slice(-EVAL_JOURNAL_MAX));
}
function saveEvalJournal(storage, journal) {
  if (storage === null || storage === void 0) return;
  try {
    storage.setItem(EVAL_JOURNAL_KEY, JSON.stringify([...journal.entries()].slice(-EVAL_JOURNAL_MAX)));
  } catch {
  }
}

// src/coach.ts
function coachRowText(advice, isDemo) {
  if (advice === null) return null;
  return isDemo ? `${advice} (demo \u2013 no AI key)` : advice;
}
async function postSessionCoach(fetchFn, url, body, timeoutMs) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: stop.signal
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (typeof data.text !== "string") return null;
    const debug = data.debug;
    return {
      text: data.text,
      fake: data.fake === true,
      debug: debug !== null && debug !== void 0 && typeof debug.prompt === "string" && typeof debug.answer === "string" ? {
        prompt: debug.prompt,
        answer: debug.answer,
        provider: typeof debug.provider === "string" ? debug.provider : "unknown",
        cached: debug.cached === true
      } : null
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function fetchSessionFeedback(fetchFn, sessionId, base = "", timeoutMs = 6e4, showOpening = true) {
  return postSessionCoach(
    fetchFn,
    `${base}/api/sessions/${sessionId}/feedback`,
    showOpening === false ? JSON.stringify({ opening: false }) : "{}",
    timeoutMs
  );
}
async function fetchSessionHint(fetchFn, sessionId, level, base = "", timeoutMs = 6e4, showOpening = true) {
  return postSessionCoach(
    fetchFn,
    `${base}/api/sessions/${sessionId}/hint`,
    showOpening === false ? JSON.stringify({ level, opening: false }) : JSON.stringify({ level }),
    timeoutMs
  );
}

// src/option_parsers.ts
function parseEngineLevel(value) {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5 ? value : 3;
}
function parseOpponentKind(value) {
  return value === "stockfish" || value === "maia" || value === "maia-adaptive" ? value : "classic";
}
function parseChallenge(value) {
  return value === "easier" || value === "harder" ? value : "even";
}
function parseMaiaRating(value) {
  const rating = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(rating)) return 1500;
  return Math.min(2600, Math.max(600, Math.round(rating)));
}

// src/view_prefs.ts
function viewPrefsOf(state) {
  return {
    orientation: state.orientation,
    autoFlip: state.autoFlip,
    hints: state.hints,
    smartHints: state.smartHints,
    showPins: state.showPins,
    showHanging: state.showHanging,
    showThreats: state.showThreats,
    showOverload: state.showOverload,
    showStockfishHints: state.showStockfishHints,
    showMaiaHints: state.showMaiaHints,
    showFeedback: state.showFeedback,
    showPreview: state.showPreview,
    showOpeningName: state.showOpeningName
  };
}
var VIEW_PREFS_KEY = "chess-view-prefs-v1";
function isBool(value) {
  return value === true || value === false;
}
function loadViewPrefs(storage) {
  let raw;
  try {
    raw = storage.getItem(VIEW_PREFS_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const data = JSON.parse(raw);
    if (data.orientation !== "white" && data.orientation !== "black") return null;
    for (const key of [
      "autoFlip",
      "hints",
      "smartHints",
      "showPins",
      "showHanging",
      "showThreats",
      "showOverload",
      "showStockfishHints",
      "showMaiaHints"
    ]) {
      if (!isBool(data[key])) return null;
    }
    if (data.showPreview !== void 0 && !isBool(data.showPreview)) return null;
    if (data.showFeedback !== void 0 && !isBool(data.showFeedback)) return null;
    const showFeedback = data.showFeedback === true || data.showFeedback === void 0 && data.showCoachHints === true;
    if (data.showOpeningName !== void 0 && !isBool(data.showOpeningName)) return null;
    return {
      orientation: data.orientation,
      autoFlip: data.autoFlip,
      hints: data.hints,
      smartHints: data.smartHints,
      showPins: data.showPins,
      showHanging: data.showHanging,
      showThreats: data.showThreats,
      showOverload: data.showOverload,
      showStockfishHints: data.showStockfishHints,
      showMaiaHints: data.showMaiaHints,
      showFeedback,
      showPreview: data.showPreview === true,
      showOpeningName: data.showOpeningName === true
    };
  } catch {
    return null;
  }
}
function saveViewPrefs(storage, prefs) {
  try {
    storage.setItem(VIEW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
  }
}

// src/client_game.ts
function startClientGame(container2, doc, options) {
  if (options.initial.analysis == null) {
    throw new Error("thin client needs a server analysis payload to render");
  }
  const storedPrefs = options.viewStorage ? loadViewPrefs(options.viewStorage) : null;
  let game = {
    ...options.initial.state,
    ...storedPrefs ?? {},
    // REQ: opening_names - new games default to on; sessions saved
    // before the toggle existed have no flag and stay off.
    showOpeningName: storedPrefs?.showOpeningName ?? options.initial.state.showOpeningName ?? false
  };
  {
    const boot2 = options.initial.state;
    if (boot2.coachGame === true && boot2.coachLayers !== null && boot2.coachLayers !== void 0) {
      game = {
        ...game,
        hints: boot2.hints ?? game.hints,
        showPins: boot2.showPins ?? game.showPins,
        showHanging: boot2.showHanging ?? game.showHanging,
        showThreats: boot2.showThreats ?? game.showThreats,
        showOverload: boot2.showOverload ?? game.showOverload
      };
    }
  }
  let analysis = options.initial.analysis;
  let opening = options.initial.opening ?? null;
  let selected = null;
  let hoverKey = null;
  const viewStorage = options.viewStorage ?? null;
  const evalJournal = loadEvalJournal(viewStorage);
  const netFetch = options.fetchFn ?? fetch;
  const persistPrefs = () => {
    if (viewStorage) saveViewPrefs(viewStorage, viewPrefsOf(game));
  };
  let tipFlight = null;
  const tipFen = () => analysis.fen;
  const tipShownLevel = () => game.coachAdvice !== null && game.coachFen === tipFen() ? game.tipLevel : 0;
  const syncTipButton = () => {
    const button = options?.tipElement;
    if (button === null || button === void 0) return;
    const shown = tipShownLevel();
    const playable = game.status === "playing" && (game.mode === "two-player" || game.turn === game.humanColor);
    button.textContent = shown >= 2 ? "Tips visat" : shown === 1 ? "Mer tips" : "Tips";
    button.disabled = !(playable && shown < 2);
  };
  const adoptAnswer = (answer) => {
    if (answer === null || answer.analysis == null) {
      console.warn("server action failed; keeping the last known position");
      return false;
    }
    const prefs = viewPrefsOf(game);
    const incoming = answer.state;
    game = incoming.coachGame === true && incoming.coachLayers !== null && incoming.coachLayers !== void 0 ? {
      ...answer.state,
      ...prefs,
      hints: incoming.hints ?? prefs.hints,
      showPins: incoming.showPins ?? prefs.showPins,
      showHanging: incoming.showHanging ?? prefs.showHanging,
      showThreats: incoming.showThreats ?? prefs.showThreats,
      showOverload: incoming.showOverload ?? prefs.showOverload
    } : { ...answer.state, ...prefs };
    analysis = answer.analysis;
    opening = answer.opening ?? null;
    selected = null;
    hoverKey = null;
    return true;
  };
  const sender = options.sender;
  const humanPlies = () => game.past.filter((snapshot) => snapshot.turn === game.humanColor).length;
  let pendingConfirm = null;
  const showConfirm = (text, run) => {
    pendingConfirm = { dialog: { text }, run };
    render();
  };
  const hideConfirm = () => {
    pendingConfirm = null;
    render();
  };
  let showCoachDebug = false;
  const renderCoachDebug = () => {
    const panel = options?.debugPanelElement;
    if (!panel) return;
    const sections = [];
    const renderSection = (title, debug) => {
      if (debug === null) return;
      sections.push(
        [
          `== ${title} ==`,
          `Provider: ${debug.provider}${debug.cached ? " (cached)" : ""}`,
          "",
          "--- Prompt ---",
          debug.prompt,
          "",
          "--- Answer ---",
          debug.answer
        ].join("\n")
      );
    };
    if (showCoachDebug) {
      renderSection("Feedback", game.feedbackDebug);
      renderSection("Tips", game.coachDebug);
    }
    if (sections.length === 0) {
      panel.textContent = "";
      panel.style?.setProperty("display", "none");
      return;
    }
    panel.textContent = sections.join("\n\n");
    panel.style?.setProperty("display", "block");
  };
  const selectedSquare = () => selected === null ? null : algebraic(selected.file, selected.row);
  const legalTargets = () => {
    const from = selectedSquare();
    if (from === null || game.status !== "playing") return [];
    return analysis.moves.filter((move) => move.from === from).map((move) => parseSquare(move.to));
  };
  const isLegalTarget2 = (file, row) => legalTargets().some((move) => move.file === file && move.row === row);
  let computerTimer;
  const COACH_THINKING_TEXT = "Coachen t\xE4nker\u2026";
  let coachThinking = null;
  const isCoachGame = () => game.coachGame === true;
  const scheduleComputerMove = () => {
    if (computerTimer !== void 0) {
      clearTimeout(computerTimer);
      computerTimer = void 0;
    }
    if (game.mode === "vs-computer" && game.turn !== game.humanColor && game.status === "playing") {
      if (isCoachGame()) {
        runCoachTurn();
        return;
      }
      computerTimer = setTimeout(
        () => {
          computerTimer = void 0;
          void sender({ type: "computerMove" }).then((answer) => {
            if (!adoptAnswer(answer)) return;
            render();
            game = { ...game, animation: null };
            refreshHints();
          });
        },
        options?.computerDelayMs ?? 400
      );
    }
  };
  const runCoachTurn = () => {
    if (coachThinking !== null) return;
    coachThinking = "player";
    render();
    void sender({ type: "coachComment" }).then((answer) => {
      if (answer !== null) {
        if (!adoptAnswer(answer)) {
          coachThinking = null;
          render();
          return;
        }
        render();
      }
      coachThinking = "coach";
      render();
      void sender({ type: "computerMove" }).then((reply) => {
        coachThinking = null;
        if (!adoptAnswer(reply)) {
          render();
          return;
        }
        render();
        game = { ...game, animation: null };
        refreshHints();
      });
    });
  };
  let feedbackFlight = null;
  const refreshFeedback = () => {
    if (!game.showFeedback || !feedbackTarget(game)) return;
    const fen = analysis.fen;
    if (game.feedbackFen === fen && game.feedbackText !== null) return;
    if (feedbackFlight === fen) return;
    feedbackFlight = fen;
    void fetchSessionFeedback(netFetch, options.initial.id, "", 6e4, game.showOpeningName).then((answer) => {
      if (feedbackFlight === fen) feedbackFlight = null;
      if (answer === null) return;
      if (analysis.fen !== fen) return;
      game = {
        ...game,
        feedbackText: answer.text,
        feedbackFen: fen,
        feedbackIsDemo: answer.fake,
        feedbackDebug: answer.debug,
        animation: null
      };
      render();
    });
  };
  const hintCache = /* @__PURE__ */ new Map();
  const inflightHints = /* @__PURE__ */ new Map();
  const hintKey = (fen) => `${fen}|L${game.aiLevel}|M${game.maiaRating}`;
  const hintFlightKey = (fen) => `${hintKey(fen)}|S${game.showStockfishHints ? 1 : 0}|H${game.showMaiaHints ? 1 : 0}`;
  const refreshHints = () => {
    refreshFeedback();
    if (!game.showStockfishHints && !game.showMaiaHints) {
      return;
    }
    if (game.status !== "playing") return;
    const fen = analysis.fen;
    if (game.hintFen === fen) return;
    const key = hintKey(fen);
    const cached = hintCache.get(key);
    if (cached !== void 0 && (!game.showStockfishHints || cached.stockfishHint !== null) && (!game.showMaiaHints || cached.maiaHint !== null)) {
      game = {
        ...game,
        stockfishHint: cached.stockfishHint,
        maiaHint: cached.maiaHint,
        hintEval: cached.hintEval,
        whiteVerdict: cached.whiteVerdict,
        blackVerdict: cached.blackVerdict,
        hintFen: fen,
        animation: null
      };
      render();
      refreshFeedback();
      return;
    }
    game = placeholderHints(game);
    render();
    const pending = game;
    const moves = analysis.moves;
    const rating = game.maiaRating;
    const flightKey = hintFlightKey(fen);
    let request = inflightHints.get(flightKey);
    if (request === void 0) {
      request = options.fetchAnalysis(fen).then((answer) => {
        if (answer === null || answer.fen !== fen) return pending;
        const merged = mergeHintAnalysis(
          pending,
          moves,
          {
            stockfish: answer.stockfish === null ? null : { score: answer.stockfish.score, best: answer.stockfish.best },
            maia: answer.maia
          },
          rating
        );
        if (merged.fetched && merged.hintEval !== null) {
          recordEval(evalJournal, fen, merged.hintEval.score);
          saveEvalJournal(viewStorage, evalJournal);
        }
        return {
          ...pending,
          stockfishHint: merged.stockfishHint,
          maiaHint: merged.maiaHint,
          hintEval: merged.hintEval,
          whiteVerdict: merged.whiteVerdict,
          blackVerdict: merged.blackVerdict,
          hintFen: merged.fetched ? fen : pending.hintFen,
          animation: null
        };
      });
      inflightHints.set(flightKey, request);
      const settle = () => {
        if (inflightHints.get(flightKey) === request) inflightHints.delete(flightKey);
      };
      void request.then(
        (next) => {
          settle();
          if (next.hintFen === fen) {
            hintCache.set(key, {
              stockfishHint: next.stockfishHint,
              maiaHint: next.maiaHint,
              hintEval: next.hintEval,
              whiteVerdict: next.whiteVerdict,
              blackVerdict: next.blackVerdict
            });
          }
        },
        () => {
          settle();
        }
      );
    }
    void request.then(
      (next) => {
        if (next.hintFen !== fen || analysis.fen !== fen) return;
        game = {
          ...game,
          stockfishHint: next.stockfishHint,
          maiaHint: next.maiaHint,
          hintFen: next.hintFen,
          hintEval: next.hintEval,
          whiteVerdict: next.whiteVerdict,
          blackVerdict: next.blackVerdict,
          animation: null
        };
        render();
        refreshFeedback();
      },
      (error) => {
        console.error("engine hint refresh failed", error);
        if (analysis.fen !== fen) return;
        game = markEnginesUnavailable(game);
        render();
        refreshFeedback();
      }
    );
  };
  const render = () => {
    const checkedKing = game.inCheck ? findKing(game.board, game.turn) : null;
    const perspective = game.mode === "vs-computer" ? game.humanColor : game.turn;
    const enemy = perspective === "white" ? "black" : "white";
    const counts = !game.hints ? null : game.smartHints ? analysis.counts[perspective] : analysis.rawCounts[perspective];
    const arrows = [];
    if (game.showPins) {
      for (const pin of analysis.pins) {
        arrows.push({
          from: pin.pinner,
          to: pin.target,
          kind: pin.absolute ? "pin-absolute" : "pin-relative"
        });
      }
    }
    if (game.showThreats) {
      for (const threat of analysis.threatArrows[enemy]) {
        arrows.push({ from: threat.from, to: threat.to, kind: "threat" });
      }
    }
    const hover = hoverKey === null ? null : analysis.hover[hoverKey] ?? null;
    if (hover !== null) {
      for (const line of hover.opened) {
        arrows.push({ from: line.from, to: line.to, kind: "line-opened" });
      }
      for (const line of hover.closed) {
        arrows.push({ from: line.from, to: line.to, kind: "line-closed" });
      }
    }
    const targets = legalTargets();
    const flight = game.animation;
    game = { ...game, animation: null };
    renderBoard(game.board, container2, doc, {
      selected,
      legalTargets: targets,
      check: checkedKing,
      orientation: game.orientation,
      animation: flight,
      lastMove: game.lastMove,
      control: counts,
      arrows,
      hanging: game.showHanging ? analysis.hanging[perspective] : [],
      overloaded: game.showOverload ? analysis.overload[perspective].map((o) => o.piece) : [],
      diff: hover === null ? null : {
        gain: [...hover.gain],
        lost: [...hover.lost],
        threats: [...hover.threats]
      },
      onSquareClick(file, row) {
        if (coachThinking !== null) return;
        if (selected !== null && targets.some((move) => move.file === file && move.row === row)) {
          const from = algebraic(selected.file, selected.row);
          const to = algebraic(file, row);
          const moveFlags = {
            hints: game.hints,
            smartHints: game.smartHints,
            showPins: game.showPins,
            showHanging: game.showHanging,
            showThreats: game.showThreats,
            showOverload: game.showOverload,
            showStockfishHints: game.showStockfishHints,
            showMaiaHints: game.showMaiaHints,
            hoverShown: hoverKey !== null
          };
          const coachShown = game.coachAdvice !== null && game.coachFen === analysis.fen;
          selected = null;
          hoverKey = null;
          render();
          void sender({ type: "move", from, to, flags: moveFlags, coachShown }).then((answer) => {
            if (!adoptAnswer(answer)) return;
            render();
            game = { ...game, animation: null };
            scheduleComputerMove();
            refreshHints();
          });
          return;
        }
        const piece = game.board[row]?.[file] ?? null;
        if (selected !== null && selected.file === file && selected.row === row) {
          selected = null;
        } else if (piece !== null && piece.color === game.turn && game.status === "playing") {
          selected = { file, row };
        } else {
          selected = null;
        }
        hoverKey = null;
        render();
      },
      onSquareHover(file, row) {
        if (!game.showPreview) {
          if (hoverKey !== null) {
            hoverKey = null;
            render();
          }
          return;
        }
        if (selected === null || game.status !== "playing") {
          if (hoverKey !== null) {
            hoverKey = null;
            render();
          }
          return;
        }
        if (!targets.some((move) => move.file === file && move.row === row)) {
          if (hoverKey !== null) {
            hoverKey = null;
            render();
          }
          return;
        }
        const key = `${algebraic(selected.file, selected.row)}${algebraic(file, row)}`;
        const next = key in analysis.hover ? key : null;
        if (next !== hoverKey) {
          hoverKey = next;
          render();
        }
      }
    });
    if (options?.statusElement) {
      renderStatus(
        options.statusElement,
        statusText({
          outcome: game.status,
          winner: game.winner,
          turn: game.turn,
          inCheck: game.inCheck
        })
      );
    }
    if (options?.capturedElement) {
      renderCaptured(options.capturedElement, doc, analysis.captured);
    }
    if (options?.adaptiveNoteElement) {
      renderAdaptiveNote(options.adaptiveNoteElement, game.adaptiveNote);
    }
    if (options?.openingElement) {
      renderOpeningName(options.openingElement, game.showOpeningName ? opening : null);
    }
    if (options?.practiceNoteElement) {
      renderPracticeNote(options.practiceNoteElement, game.practice);
    }
    if (options?.drillAbortElement) {
      const ongoing = game.practice !== null && game.practice.status === "ongoing";
      options.drillAbortElement.style?.setProperty("display", ongoing ? "" : "none");
      options.drillAbortElement.disabled = !ongoing;
    }
    if (options?.resignElement) {
      renderResignButton(
        options.resignElement,
        game.adaptive === true && game.status === "playing",
        humanPlies() >= 1
      );
    }
    if (options?.confirmDialogElement && options?.confirmTextElement) {
      renderConfirm(
        options.confirmDialogElement,
        options.confirmTextElement,
        pendingConfirm === null ? null : pendingConfirm.dialog
      );
    }
    if (options?.undoElement) {
      options.undoElement.disabled = game.past.length === 0 || coachThinking !== null;
    }
    if (options?.redoElement) {
      options.redoElement.disabled = game.future.length === 0 || coachThinking !== null;
    }
    if (options?.engineGraphElement) {
      options.engineGraphElement.className = game.showStockfishHints ? "graph-on" : "";
      renderEvalGraph(
        options.engineGraphElement,
        doc,
        // REQ: eval_graph - plot journaled scores: the server clears
        // per-position hint data on every action.
        game.showStockfishHints ? evalGraphPoints(stateWithJournalEvals(game, evalJournal)) : []
      );
    }
    if (options?.engineHintsElement) {
      const thinking = coachThinking !== null && isCoachGame();
      const coachFeedbackShown = game.feedbackText !== null && isCoachGame();
      const boxOpen = game.showStockfishHints || game.showMaiaHints || game.showFeedback || game.coachAdvice !== null || coachFeedbackShown || thinking;
      options.engineHintsElement.className = boxOpen ? "hints-on" : "";
      const thinkingFeedback = thinking && coachThinking === "player" ? COACH_THINKING_TEXT : null;
      const thinkingCoach = thinking && coachThinking === "coach" ? COACH_THINKING_TEXT : null;
      renderEngineHints(
        options.engineHintsElement,
        doc,
        boxOpen ? {
          stockfish: game.showStockfishHints ? game.stockfishHint : null,
          maia: game.showMaiaHints ? game.maiaHint : null,
          coach: thinkingCoach ?? coachRowText(game.coachAdvice, game.coachIsDemo),
          feedback: thinkingFeedback ?? (game.showFeedback || thinking || coachFeedbackShown ? coachRowText(game.feedbackText, game.feedbackIsDemo) : null)
        } : { stockfish: null, maia: null, coach: null, feedback: null }
      );
    }
    if (options?.autoFlipElement) {
      options.autoFlipElement.checked = game.autoFlip;
    }
    syncTipButton();
    if (options?.hintsElement) {
      options.hintsElement.checked = game.hints;
    }
    if (options?.previewElement) {
      options.previewElement.checked = game.showPreview === true;
    }
    if (options?.smartHintsElement) {
      options.smartHintsElement.checked = game.smartHints;
    }
    if (options?.pinsElement) {
      options.pinsElement.checked = game.showPins;
    }
    if (options?.hangingElement) {
      options.hangingElement.checked = game.showHanging;
    }
    if (options?.threatsElement) {
      options.threatsElement.checked = game.showThreats;
    }
    if (options?.overloadElement) {
      options.overloadElement.checked = game.showOverload;
    }
    renderCoachDebug();
  };
  const syncModeElement = () => {
    if (options?.modeElement) {
      options.modeElement.value = game.mode === "two-player" ? "two-player" : game.humanColor;
    }
  };
  const syncLevelElement = () => {
    if (options?.levelElement) {
      options.levelElement.value = String(game.aiLevel);
    }
  };
  const syncEngineElement = () => {
    if (options?.engineElement) {
      options.engineElement.value = game.opponent;
    }
  };
  const syncRatingElement = () => {
    if (options?.ratingElement) {
      options.ratingElement.value = String(game.maiaRating);
    }
  };
  const syncChallengeElement = () => {
    if (options?.challengeElement) {
      options.challengeElement.value = game.adaptiveChallenge;
    }
  };
  const syncEngineHintToggles = () => {
    if (options?.sfHintsElement) {
      options.sfHintsElement.checked = game.showStockfishHints;
    }
    if (options?.maiaHintsElement) {
      options.maiaHintsElement.checked = game.showMaiaHints;
    }
    if (options?.feedbackHintsElement) {
      options.feedbackHintsElement.checked = game.showFeedback;
    }
    if (options?.openingToggleElement) {
      options.openingToggleElement.checked = game.showOpeningName;
    }
  };
  const screens = {
    menu: options?.menuScreenElement,
    setup: options?.setupScreenElement,
    settings: options?.settingsScreenElement,
    practice: options?.practiceScreenElement,
    about: options?.aboutScreenElement,
    game: options?.gameScreenElement,
    profile: options?.profileScreenElement
  };
  const hasScreens = Object.values(screens).some((el) => el !== null && el !== void 0);
  const showScreen = (name) => {
    if (!hasScreens) return;
    for (const [key, element] of Object.entries(screens)) {
      element?.style?.setProperty("display", key === name ? "block" : "none");
    }
  };
  const setToggle = (patch) => {
    game = { ...game, ...patch };
    persistPrefs();
    render();
  };
  if (options?.hintsElement) {
    const checkbox = options.hintsElement;
    checkbox.addEventListener("change", () => {
      setToggle({ hints: checkbox.checked === true });
    });
  }
  if (options?.previewElement) {
    const checkbox = options.previewElement;
    checkbox.addEventListener("change", () => {
      setToggle({ showPreview: checkbox.checked === true });
      hoverKey = null;
      render();
    });
  }
  const layerToggles = [
    [options?.smartHintsElement, (on) => ({ smartHints: on })],
    [options?.pinsElement, (on) => ({ showPins: on })],
    [options?.hangingElement, (on) => ({ showHanging: on })],
    [options?.threatsElement, (on) => ({ showThreats: on })],
    [options?.overloadElement, (on) => ({ showOverload: on })]
  ];
  for (const [element, patch] of layerToggles) {
    if (element === null || element === void 0) continue;
    const checkbox = element;
    checkbox.addEventListener("change", () => {
      setToggle(patch(checkbox.checked === true));
    });
  }
  if (options?.flipElement) {
    const button = options.flipElement;
    button.addEventListener("click", () => {
      game = {
        ...game,
        orientation: game.orientation === "white" ? "black" : "white"
      };
      persistPrefs();
      render();
    });
  }
  if (options?.autoFlipElement) {
    const checkbox = options.autoFlipElement;
    checkbox.addEventListener("change", () => {
      const autoFlip = checkbox.checked === true;
      game = {
        ...game,
        autoFlip,
        orientation: autoFlip ? game.turn : game.orientation
      };
      persistPrefs();
      render();
    });
  }
  if (options?.tipElement) {
    const button = options.tipElement;
    button.addEventListener("click", () => {
      const fen = tipFen();
      const shown = tipShownLevel();
      if (shown >= 2) return;
      const level = shown + 1;
      const flight = `${fen}|${level}`;
      if (tipFlight === flight) return;
      tipFlight = flight;
      void fetchSessionHint(netFetch, options.initial.id, level, "", 6e4, game.showOpeningName).then((answer) => {
        if (tipFlight === flight) tipFlight = null;
        if (answer === null) return;
        if (tipFen() !== fen) return;
        game = {
          ...game,
          coachAdvice: answer.text,
          coachFen: fen,
          coachIsDemo: answer.fake,
          coachDebug: answer.debug,
          tipLevel: level,
          animation: null
        };
        render();
      });
    });
  }
  if (options?.setupButtonElement) {
    const button = options.setupButtonElement;
    button.addEventListener("click", () => showScreen("setup"));
  }
  if (options?.continueButtonElement) {
    const button = options.continueButtonElement;
    button.addEventListener("click", () => showScreen("game"));
  }
  if (options?.practiceButtonElement) {
    const button = options.practiceButtonElement;
    button.addEventListener("click", () => {
      showScreen("practice");
      void refreshDrillFamilies();
    });
  }
  if (options?.settingsButtonElement) {
    const button = options.settingsButtonElement;
    button.addEventListener("click", () => {
      showScreen("settings");
    });
  }
  if (options?.aboutButtonElement) {
    const button = options.aboutButtonElement;
    button.addEventListener("click", () => showScreen("about"));
  }
  if (options?.profileButtonElement) {
    const button = options.profileButtonElement;
    const loadProfile = options.getProfile ?? (() => fetchProfilePayload(netFetch));
    button.addEventListener("click", () => {
      showScreen("profile");
      if (options?.profileElement) {
        const target = options.profileElement;
        const historyStorage = viewStorage ?? null;
        void loadProfile().then(
          (payload) => renderProfile(target, doc, payload === null ? null : profileViewOf(payload), historyStorage),
          () => renderProfile(target, doc, null, historyStorage)
        );
      }
    });
  }
  for (const button of options?.backToMenuElements ?? []) {
    button.addEventListener("click", () => showScreen("menu"));
  }
  if (options?.undoElement) {
    const button = options.undoElement;
    button.addEventListener("click", () => {
      void (async () => {
        let answer = await sender({ type: "undo" });
        while (answer !== null && answer.analysis != null && answer.state.mode === "vs-computer" && answer.state.status === "playing" && answer.state.turn !== answer.state.humanColor && answer.state.past.length > 0) {
          answer = await sender({ type: "undo" });
        }
        if (!adoptAnswer(answer)) return;
        render();
        refreshHints();
      })();
    });
  }
  if (options?.redoElement) {
    const button = options.redoElement;
    button.addEventListener("click", () => {
      void sender({ type: "redo" }).then((answer) => {
        if (!adoptAnswer(answer)) return;
        render();
        scheduleComputerMove();
        refreshHints();
      });
    });
  }
  render();
  syncModeElement();
  syncLevelElement();
  syncEngineElement();
  syncRatingElement();
  syncChallengeElement();
  syncEngineHintToggles();
  showScreen("menu");
  if (game.opponent === "coach") {
    showConfirm(
      "Detta coachparti \xE4r sparat fr\xE5n den gamla motorlistan och kan inte forts\xE4ttas. Starta ett nytt coachparti under \xD6va?",
      () => showScreen("practice")
    );
  }
  if (options?.levelElement) {
    const select = options.levelElement;
    select.addEventListener("change", () => {
      game = { ...game, aiLevel: parseEngineLevel(Number(select.value)) };
      render();
      void sender({ type: "settings", patch: { aiLevel: game.aiLevel } });
    });
  }
  if (options?.confirmOkElement) {
    options.confirmOkElement.addEventListener("click", () => {
      const pending = pendingConfirm;
      pendingConfirm = null;
      render();
      pending?.run();
    });
  }
  if (options?.confirmCancelElement) {
    options.confirmCancelElement.addEventListener("click", () => {
      hideConfirm();
    });
  }
  const afterNewGame = (answer) => {
    if (answer === null || !adoptAnswer(answer)) return;
    coachThinking = null;
    if (answer.state.mode === "vs-computer") {
      game = { ...game, orientation: answer.state.orientation };
      persistPrefs();
    }
    render();
    syncModeElement();
    syncLevelElement();
    syncEngineElement();
    syncRatingElement();
    syncChallengeElement();
    showScreen("game");
    scheduleComputerMove();
    refreshHints();
  };
  if (options?.newGameElement) {
    const button = options.newGameElement;
    const sendNewGame = () => {
      const selection = options.modeElement?.value;
      const humanColor = selection === "black" ? "black" : "white";
      const mode = selection === "two-player" || selection === void 0 ? "two-player" : "vs-computer";
      void sender({
        type: "newGame",
        mode,
        humanColor,
        aiLevel: parseEngineLevel(Number(options.levelElement?.value)),
        opponent: options?.engineElement ? parseOpponentKind(options.engineElement.value) : game.opponent,
        maiaRating: options?.ratingElement ? parseMaiaRating(options.ratingElement.value) : game.maiaRating,
        challenge: options?.challengeElement ? parseChallenge(options.challengeElement.value) : game.adaptiveChallenge
      }).then(afterNewGame);
    };
    button.addEventListener("click", () => {
      if (game.adaptive === true && game.status === "playing" && humanPlies() >= 4) {
        showConfirm("Partiet p\xE5g\xE5r. Avbryta och r\xE4kna det som f\xF6rlust?", sendNewGame);
        return;
      }
      sendNewGame();
    });
  }
  if (options?.resignElement) {
    const button = options.resignElement;
    button.addEventListener("click", () => {
      if (game.adaptive !== true || game.status !== "playing" || humanPlies() < 1) return;
      showConfirm("Ge upp partiet? Det r\xE4knas som f\xF6rlust.", () => {
        void sender({ type: "resign" }).then((answer) => {
          if (answer === null || !adoptAnswer(answer)) return;
          render();
          refreshHints();
        });
      });
    });
  }
  if (options?.engineElement) {
    const select = options.engineElement;
    select.addEventListener("change", () => {
      game = {
        ...game,
        opponent: parseOpponentKind(select.value),
        stockfishHint: null,
        maiaHint: null,
        hintFen: null
      };
      render();
      void sender({ type: "settings", patch: { opponent: game.opponent } });
      scheduleComputerMove();
      refreshHints();
    });
  }
  if (options?.ratingElement) {
    const select = options.ratingElement;
    select.addEventListener("change", () => {
      game = { ...game, maiaRating: parseMaiaRating(select.value), hintFen: null };
      render();
      void sender({ type: "settings", patch: { maiaRating: game.maiaRating } });
      refreshHints();
    });
  }
  const hintToggles = [
    [options?.sfHintsElement, (on) => ({ showStockfishHints: on })],
    [options?.maiaHintsElement, (on) => ({ showMaiaHints: on })]
  ];
  for (const [element, patch] of hintToggles) {
    if (element === null || element === void 0) continue;
    const checkbox = element;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      game = {
        ...game,
        ...patch(on),
        stockfishHint: on ? game.stockfishHint : null,
        maiaHint: on ? game.maiaHint : null,
        hintFen: null
      };
      persistPrefs();
      render();
      refreshHints();
    });
  }
  if (options?.coachDebugElement) {
    const checkbox = options.coachDebugElement;
    checkbox.addEventListener("change", () => {
      showCoachDebug = checkbox.checked === true;
      renderCoachDebug();
    });
  }
  if (options?.openingToggleElement) {
    const checkbox = options.openingToggleElement;
    checkbox.addEventListener("change", () => {
      game = { ...game, showOpeningName: checkbox.checked === true };
      persistPrefs();
      render();
    });
  }
  if (options?.feedbackHintsElement) {
    const checkbox = options.feedbackHintsElement;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      game = {
        ...game,
        showFeedback: on,
        feedbackText: on ? game.feedbackText : null,
        feedbackFen: on ? game.feedbackFen : null,
        feedbackIsDemo: on ? game.feedbackIsDemo : false,
        feedbackDebug: on ? game.feedbackDebug : null
      };
      persistPrefs();
      render();
      refreshFeedback();
    });
  }
  const drillStatus = (text) => {
    if (options?.drillStatusElement) options.drillStatusElement.textContent = text;
  };
  const drillSelectValue = (element) => typeof element?.value === "string" ? element.value : "";
  const refreshDrillRecommendation = async () => {
    const familyId = drillSelectValue(options?.drillFamilyElement);
    if (familyId === "") return;
    const color = drillSelectValue(options?.drillColorElement) === "black" ? "black" : "white";
    const detail = await fetchOpeningFamilyDetail(netFetch, familyId);
    if (detail === null) {
      drillStatus("Kunde inte ladda linjer f\xF6r familjen.");
      return;
    }
    const pick = color === "black" ? detail.recommended.black : detail.recommended.white;
    const shown = pick ?? detail.mainLine;
    drillStatus(
      shown === null ? "Ingen linje att \xF6va i familjen." : `Rekommenderad linje: ${shown.lineName} (${pick?.reason === "svagaste" ? "din svagaste" : "huvudlinje"}).`
    );
  };
  const refreshDrillFamilies = async () => {
    const select = options?.drillFamilyElement;
    if (select === null || select === void 0) return;
    const families = await fetchOpeningFamilies(netFetch);
    if (families === null) {
      drillStatus("Kunde inte ladda \xF6ppningsfamiljer.");
      return;
    }
    select.innerHTML = "";
    for (const family of families) {
      const option = doc.createElement("option");
      option.setAttribute("value", family.id);
      option.textContent = `${family.name} (${family.lines} linjer)`;
      select.appendChild(option);
    }
    if (families.length === 0) {
      drillStatus("Inga \xF6ppningsfamiljer i boken \xE4nnu.");
      return;
    }
    select.value = families[0].id;
    await refreshDrillRecommendation();
  };
  if (options?.drillFamilyElement) {
    options.drillFamilyElement.addEventListener("change", () => void refreshDrillRecommendation());
  }
  if (options?.drillColorElement) {
    options.drillColorElement.addEventListener("change", () => void refreshDrillRecommendation());
  }
  if (options?.drillStartElement) {
    const button = options.drillStartElement;
    button.addEventListener("click", () => {
      const familyId = drillSelectValue(options?.drillFamilyElement);
      if (familyId === "") {
        drillStatus("V\xE4lj en \xF6ppningsfamilj f\xF6rst.");
        return;
      }
      const humanColor = drillSelectValue(options?.drillColorElement) === "black" ? "black" : "white";
      const lineSource = drillSelectValue(options?.drillLineElement) === "huvudlinje" ? "huvudlinje" : "rekommenderad";
      const drillMode = drillSelectValue(options?.drillModeElement) === "avbryt" ? "avbryt" : "fortsatt";
      drillStatus("Startar \xF6vning \u2026");
      void sender({
        type: "newGame",
        mode: "vs-computer",
        humanColor,
        aiLevel: game.aiLevel,
        opponent: game.opponent,
        maiaRating: game.maiaRating,
        challenge: game.adaptiveChallenge,
        practice: { familyId, color: humanColor, mode: drillMode, lineSource }
      }).then((answer) => {
        if (answer === null) {
          drillStatus("Kunde inte starta \xF6vningen.");
          return;
        }
        drillStatus("");
        afterNewGame(answer);
      });
    });
  }
  if (options?.drillAbortElement) {
    const button = options.drillAbortElement;
    button.addEventListener("click", () => {
      if (game.practice === null || game.practice.status !== "ongoing") return;
      void sender({ type: "abortPractice" }).then((answer) => {
        if (answer === null || !adoptAnswer(answer)) return;
        render();
        scheduleComputerMove();
        refreshHints();
      });
    });
  }
  const coachStatus = (text) => {
    if (options?.coachStatusElement) options.coachStatusElement.textContent = text;
  };
  if (options?.coachStartElement) {
    const button = options.coachStartElement;
    button.addEventListener("click", () => {
      coachStatus("Startar coachparti \u2026");
      void sender({
        type: "newGame",
        mode: "vs-computer",
        humanColor: game.humanColor,
        aiLevel: game.aiLevel,
        opponent: game.opponent,
        maiaRating: game.maiaRating,
        challenge: game.adaptiveChallenge,
        coach: true
      }).then((answer) => {
        if (answer === null) {
          coachStatus("Kunde inte starta coachpartiet. F\xF6rs\xF6k igen.");
          return;
        }
        coachStatus("");
        afterNewGame(answer);
      });
    });
  }
  scheduleComputerMove();
  refreshHints();
  void refreshDrillFamilies();
  const stop = () => {
    if (computerTimer !== void 0) {
      clearTimeout(computerTimer);
      computerTimer = void 0;
    }
  };
  if (options?.getVersion && options?.onNewVersion && options?.pollIntervalMs) {
    const versionElement = options?.versionElement ?? null;
    const stopWatching = watchForUpdates({
      getVersion: options.getVersion,
      onNewVersion: options.onNewVersion,
      onVersion: versionElement ? (version) => renderVersion(versionElement, version) : void 0,
      pollIntervalMs: options.pollIntervalMs
    });
    return () => {
      stop();
      stopWatching();
    };
  }
  return stop;
}

// src/reconnect.ts
function createReconnect(options) {
  const pollMs = options.pollMs ?? 5e3;
  const set = options.setTimeout ?? setTimeout;
  const clear = options.clearTimeout ?? clearTimeout;
  let down = false;
  let timer;
  let stopped = false;
  const poll = () => {
    if (stopped) return;
    timer = void 0;
    void options.probe().then((reachable) => {
      if (stopped) return;
      if (reachable) {
        noteSuccess();
      } else {
        timer = set(() => poll(), pollMs);
      }
    });
  };
  const arm = () => {
    if (stopped || timer !== void 0) return;
    timer = set(() => poll(), pollMs);
  };
  function noteFailure() {
    if (down || stopped) return;
    down = true;
    options.onDown();
    arm();
  }
  function noteSuccess() {
    if (stopped) return;
    if (down) {
      down = false;
      options.onUp();
    }
    if (timer !== void 0) {
      clear(timer);
      timer = void 0;
    }
  }
  function stop() {
    stopped = true;
    if (timer !== void 0) {
      clear(timer);
      timer = void 0;
    }
  }
  return {
    noteFailure,
    noteSuccess,
    isDown: () => down,
    stop
  };
}

// src/main.ts
var container = document.getElementById("board");
if (container === null) {
  throw new Error("Missing #board element");
}
var root = container;
function getStorage() {
  try {
    return localStorage;
  } catch {
    return void 0;
  }
}
var banner = document.getElementById("conn-banner");
var OFFLINE_TEXT = "Servern svarar inte. Partiet ligger kvar p\xE5 servern \u2013 f\xF6rs\xF6ker ansluta igen\u2026";
var showBanner = (text) => {
  if (banner === null) return;
  if (text === null) {
    banner.setAttribute("hidden", "");
    banner.textContent = "";
  } else {
    banner.removeAttribute("hidden");
    banner.textContent = text;
  }
};
function showOffline() {
  root.textContent = "";
  const notice = document.createElement("p");
  notice.id = "server-offline";
  notice.textContent = "Servern svarar inte. Partiet ligger kvar p\xE5 servern \u2014 f\xF6rs\xF6ker ansluta igen\u2026";
  root.appendChild(notice);
}
async function boot() {
  const storage = getStorage();
  let session = null;
  try {
    session = storage ? await ensureServerSession(fetch, storage) : null;
  } catch {
    session = null;
  }
  if (session === null || session.analysis == null) {
    showOffline();
    showBanner(OFFLINE_TEXT);
    setTimeout(() => void boot(), 5e3);
    return;
  }
  showBanner(null);
  const sessionId = session.id;
  const watch = createReconnect({
    probe: async () => await fetchSessionState(fetch, sessionId).catch(() => null) !== null,
    onDown: () => showBanner(OFFLINE_TEXT),
    onUp: () => {
      showBanner(null);
      location.reload();
    },
    pollMs: 5e3
  });
  const watchedFetch = (async (input, init) => {
    try {
      const response = await fetch(input, init);
      watch.noteSuccess();
      return response;
    } catch (error) {
      watch.noteFailure();
      throw error;
    }
  });
  startClientGame(root, document, {
    sender: async (action) => postSessionAction(watchedFetch, sessionId, action),
    initial: session,
    fetchAnalysis: async (fen) => {
      const answer = await fetchEngineAnalysis(watchedFetch, sessionId, { multipv: 1, depth: 12 });
      if (answer === null || answer.fen !== fen) return null;
      return answer;
    },
    // REQ: robustness - tips, feedback and the profile menu share the
    // watched fetch, so their failures raise the offline banner too.
    fetchFn: watchedFetch,
    viewStorage: storage,
    statusElement: document.getElementById("status"),
    // REQ: opening_names - the row under the turn marker and its
    // toggle in the Engine advice group.
    openingElement: document.getElementById("opening"),
    openingToggleElement: document.getElementById("opening-toggle"),
    // REQ: opening_knowledge - the drill status line, picker and abort.
    practiceNoteElement: document.getElementById("practice-note"),
    drillFamilyElement: document.getElementById("drill-family"),
    drillColorElement: document.getElementById("drill-color"),
    drillLineElement: document.getElementById("drill-line"),
    drillModeElement: document.getElementById("drill-mode"),
    drillStartElement: document.getElementById("drill-start"),
    drillStatusElement: document.getElementById("drill-status"),
    drillAbortElement: document.getElementById("drill-abort"),
    coachStartElement: document.getElementById("coach-start"),
    coachStatusElement: document.getElementById("coach-status"),
    capturedElement: document.getElementById("captured"),
    newGameElement: document.getElementById("new-game"),
    flipElement: document.getElementById("flip-board"),
    undoElement: document.getElementById("undo"),
    redoElement: document.getElementById("redo"),
    resignElement: document.getElementById("resign"),
    confirmDialogElement: document.getElementById("confirm-dialog"),
    confirmTextElement: document.getElementById("confirm-text"),
    confirmOkElement: document.getElementById("confirm-ok"),
    confirmCancelElement: document.getElementById("confirm-cancel"),
    tipElement: document.getElementById("tip-button"),
    autoFlipElement: document.getElementById("auto-flip"),
    hintsElement: document.getElementById("hints"),
    previewElement: document.getElementById("preview"),
    smartHintsElement: document.getElementById("smart-hints"),
    pinsElement: document.getElementById("pins"),
    hangingElement: document.getElementById("hanging"),
    threatsElement: document.getElementById("threats"),
    overloadElement: document.getElementById("overload"),
    levelElement: document.getElementById("ai-level"),
    modeElement: document.getElementById("game-mode"),
    engineElement: document.getElementById("engine"),
    ratingElement: document.getElementById("maia-rating"),
    challengeElement: document.getElementById("challenge"),
    adaptiveNoteElement: document.getElementById("adaptive-note"),
    sfHintsElement: document.getElementById("sf-hints"),
    maiaHintsElement: document.getElementById("maia-hints"),
    feedbackHintsElement: document.getElementById("feedback-hints"),
    coachDebugElement: document.getElementById("coach-debug"),
    debugPanelElement: document.getElementById("coach-debug-panel"),
    engineHintsElement: document.getElementById("engine-hints"),
    engineGraphElement: document.getElementById("eval-graph"),
    menuScreenElement: document.getElementById("screen-menu"),
    setupScreenElement: document.getElementById("screen-setup"),
    settingsScreenElement: document.getElementById("screen-settings"),
    practiceScreenElement: document.getElementById("screen-practice"),
    aboutScreenElement: document.getElementById("screen-about"),
    gameScreenElement: document.getElementById("screen-game"),
    profileScreenElement: document.getElementById("screen-profile"),
    setupButtonElement: document.getElementById("goto-setup"),
    continueButtonElement: document.getElementById("goto-game"),
    practiceButtonElement: document.getElementById("goto-practice"),
    settingsButtonElement: document.getElementById("goto-settings"),
    aboutButtonElement: document.getElementById("goto-about"),
    profileButtonElement: document.getElementById("goto-profile"),
    profileElement: document.getElementById("profile"),
    backToMenuElements: [
      document.getElementById("game-menu"),
      document.getElementById("setup-menu"),
      document.getElementById("settings-menu"),
      document.getElementById("practice-menu"),
      document.getElementById("about-menu"),
      document.getElementById("profile-menu")
    ].filter((el) => el !== null),
    versionElement: document.getElementById("client-version"),
    pollIntervalMs: 5e3,
    getVersion: async () => {
      try {
        return await fetchVersion("/version", watchedFetch);
      } catch (error) {
        console.warn("version poll failed", error);
        throw error;
      }
    },
    onNewVersion: () => {
      console.info("new client version available; reloading");
      location.reload();
    }
  });
}
void boot();
