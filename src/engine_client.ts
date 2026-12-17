// REQ: server_analysis - client-side worker-engine play and hint rows.
// This module drives the Stockfish/Maia Web Workers that stay in the
// browser until phase 3 moves them server-side. It imports no analysis
// and no classic motor: positions are fingerprinted with FEN from the
// model, and SAN names come from the server payload's move list.
import { allLegalMoves, toFen } from "./model.ts";
import type { Color, Move } from "./model.ts";
import { parseSquare } from "./analysis/squares.ts";
import type { GameState, OpponentKind, StorageLike } from "./controller.ts";
import type { EngineChooser } from "./engine.ts";
import type {
  AnalyseProgress,
  BestMoveResult,
  Engine,
  EngineLimits,
  EngineMove,
  EngineScore,
} from "./engines/types.ts";
import {
  capitalize,
  describeEval,
  maiaFrequencyWord,
  moveEvalLoss,
  moveVerdict,
} from "./hints/engine_hints.ts";
import type { LegalMoveInfo } from "./position_payload.ts";

// REQ: engine_opponent - per-engine play limits for the Engine interface.
export function engineLimitsFor(kind: OpponentKind, state: GameState): EngineLimits {
  if (kind === "stockfish") return { level: state.aiLevel };
  if (kind === "maia") return { elo: state.maiaRating, temperature: 1 };
  // REQ: mixed_opponent - the mixed reply fans out to per-engine limits
  // instead of one shared set, so it carries none itself.
  if (kind === "mixed") return {};
  return {};
}

// REQ: computer_opponent
export function chooseRandomMove(moves: readonly Move[], random: () => number = Math.random): Move | null {
  if (moves.length === 0) return null;
  return moves[Math.floor(random() * moves.length) % moves.length];
}

// REQ: takeback - a restorable position: the board plus the cached engine
// calculations.
export interface PositionSnapshot {
  readonly board: GameState["board"];
  readonly turn: GameState["turn"];
  readonly selected: GameState["selected"];
  readonly legalTargets: GameState["legalTargets"];
  readonly enPassantTarget: GameState["enPassantTarget"];
  readonly castlingRights: GameState["castlingRights"];
  readonly status: GameState["status"];
  readonly winner: GameState["winner"];
  readonly inCheck: GameState["inCheck"];
  readonly stockfishHint: string | null;
  readonly maiaHint: string | null;
  readonly hintFen: string | null;
  readonly hintEval: GameState["hintEval"];
  readonly lastMove: GameState["lastMove"];
  readonly lastMoveSan: string | null;
  readonly whiteVerdict: string | null;
  readonly blackVerdict: string | null;
}

// REQ: takeback - snapshot the restorable part of a position.
export function snapshotOf(state: GameState): PositionSnapshot {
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
    blackVerdict: state.blackVerdict,
  };
}

// REQ: engine_opponent - one computer reply through an Engine, verified
// legal against the position. A stale or failed answer resolves to null
// so the caller can surface the outage instead of playing a wrong move.
export async function engineComputerMove(
  state: GameState,
  engine: Engine,
  random: () => number = Math.random,
): Promise<Move | null> {
  if (state.mode !== "vs-computer" || state.turn === state.humanColor || state.status !== "playing") {
    return null;
  }
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  let result: BestMoveResult | null = null;
  try {
    result = await engine.bestMove(fen, engineLimitsFor(state.opponent, state));
  } catch {
    result = null;
  }
  if (result === null || result.fen !== fen || result.move === null) return null;
  const all = allLegalMoves(state.board, state.turn, state.enPassantTarget, state.castlingRights);
  const from = parseSquare(result.move.from);
  const to = parseSquare(result.move.to);
  const match =
    all.find(
      (move) =>
        move.fromFile === from.file &&
        move.fromRow === from.row &&
        move.toFile === to.file &&
        move.toRow === to.row,
    ) ?? null;
  if (match !== null) return match;
  return chooseRandomMove(all, random);
}

// REQ: mixed_opponent - one computer reply pooled from every model: one
// classic move, up to three Stockfish MultiPV lines at the game level,
// and three temperature-sampled Maia moves at the game rating.
// Duplicates (from/to plus promotion) collapse, illegal or missing
// answers are ignored, and the pick is uniform among the legal
// survivors. An empty pool falls back to a random legal move so the
// game never stalls; null only means it is not the computer's turn.
export interface MixedEngineDeps {
  readonly stockfish?: Engine | null;
  readonly maia?: Engine | null;
}

// REQ: mixed_opponent - the dedup key: from/to plus promotion, so e7e8q
// and e7e8r count as different candidates.
export function mixedMoveKey(move: {
  readonly from: string;
  readonly to: string;
  readonly promotion?: string;
}): string {
  return `${move.from}${move.to}${move.promotion ?? ""}`;
}

const MIXED_STOCKFISH_LINES = 3;
const MIXED_MAIA_SAMPLES = 3;
const MIXED_LAN_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

function mixedCandidateFromLine(line: string): EngineMove | null {
  const first = line.trim().split(/\s+/)[0] ?? "";
  if (!MIXED_LAN_PATTERN.test(first)) return null;
  if (first.length > 4) return { from: first.slice(0, 2), to: first.slice(2, 4), promotion: first[4] };
  return { from: first.slice(0, 2), to: first.slice(2, 4) };
}

function algebraicSquare(file: number, row: number): string {
  return `${"abcdefgh"[file]}${8 - row}`;
}

export async function mixedEngineComputerMove(
  state: GameState,
  deps: MixedEngineDeps,
  classic: EngineChooser | null = null,
  random: () => number = Math.random,
): Promise<Move | null> {
  if (state.mode !== "vs-computer" || state.turn === state.humanColor || state.status !== "playing") {
    return null;
  }
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  const candidates: EngineMove[] = [];
  if (classic !== null) {
    try {
      const pick = classic(state.board, state.turn, state.castlingRights, state.enPassantTarget);
      if (pick !== null) {
        candidates.push({
          from: algebraicSquare(pick.fromFile, pick.fromRow),
          to: algebraicSquare(pick.toFile, pick.toRow),
        });
      }
    } catch {
      // A failed classic suggestion is ignored like any missing answer.
    }
  }
  if (deps.stockfish !== null && deps.stockfish !== undefined) {
    try {
      const analysis = await deps.stockfish.analyse(fen, {
        level: state.aiLevel,
        multipv: MIXED_STOCKFISH_LINES,
      });
      if (analysis.fen === fen) {
        for (const line of analysis.pv.slice(0, MIXED_STOCKFISH_LINES)) {
          const candidate = mixedCandidateFromLine(line);
          if (candidate !== null) candidates.push(candidate);
        }
      }
    } catch {
      // A failed Stockfish answer only shrinks the pool.
    }
  }
  if (deps.maia !== null && deps.maia !== undefined) {
    for (let sample = 0; sample < MIXED_MAIA_SAMPLES; sample += 1) {
      try {
        const result = await deps.maia.bestMove(fen, { elo: state.maiaRating, temperature: 1 });
        if (result.fen === fen && result.move !== null) candidates.push(result.move);
      } catch {
        // A failed Maia sample only shrinks the pool.
      }
    }
  }
  const seen = new Set<string>();
  const unique = candidates.filter((candidate) => {
    const key = mixedMoveKey(candidate);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const all = allLegalMoves(state.board, state.turn, state.enPassantTarget, state.castlingRights);
  if (all.length === 0) return null;
  const legal = unique
    .map((candidate) => {
      const from = parseSquare(candidate.from);
      const to = parseSquare(candidate.to);
      return (
        all.find(
          (move) =>
            move.fromFile === from.file &&
            move.fromRow === from.row &&
            move.toFile === to.file &&
            move.toRow === to.row,
        ) ?? null
      );
    })
    .filter((move): move is Move => move !== null);
  if (legal.length === 0) return chooseRandomMove(all, random);
  return legal[Math.floor(random() * legal.length) % legal.length];
}

// REQ: engine_hints
export interface EngineHintDeps {
  readonly stockfish?: Engine | null;
  readonly maia?: Engine | null;
  readonly maiaRating?: number;
}

function sanForMove(moves: readonly LegalMoveInfo[], from: string, to: string): string | null {
  return moves.find((move) => move.from === from && move.to === to)?.san ?? null;
}

// REQ: engine_hints - name an engine that cannot answer instead of going
// quiet; a later refresh retries.
export function markEnginesUnavailable(state: GameState): GameState {
  return {
    ...state,
    stockfishHint:
      state.showStockfishHints && state.stockfishHint === null
        ? "Stockfish is unavailable right now"
        : state.stockfishHint,
    maiaHint:
      state.showMaiaHints && state.maiaHint === null ? "Maia is unavailable right now" : state.maiaHint,
  };
}

// REQ: engine_hints - placeholder rows while the first answers load, so an
// enabled hint never looks dead while engines boot or download.
export function placeholderHints(state: GameState): GameState {
  return {
    ...state,
    stockfishHint:
      state.showStockfishHints && state.stockfishHint === null ? "Analyzing…" : state.stockfishHint,
    maiaHint: state.showMaiaHints && state.maiaHint === null ? "Analyzing…" : state.maiaHint,
  };
}

// REQ: engine_hints - progress text for the hint row while Stockfish is
// still searching, so an enabled hint never looks stuck on a slow device.
export function analyzingProgress(depthSeen: number, depthTarget: number): string {
  return `Analyzing… depth ${depthSeen}/${depthTarget}`;
}

// REQ: engine_hints - engine answers in server shape: the Stockfish score
// with best move plus the Maia top moves. Shared by the browser worker
// path and the server analysis path.
export interface ServerHintInputs {
  readonly stockfish: {
    readonly score: EngineScore | null;
    readonly best: { readonly from: string; readonly to: string; readonly promotion?: string } | null;
  } | null;
  readonly maia: {
    readonly probs: readonly {
      readonly move: string;
      readonly from: string;
      readonly to: string;
      readonly promotion?: string;
      readonly probability: number;
    }[];
  } | null;
}

// REQ: engine_hints - merge engine answers into hint rows. Pure facts in,
// rendered strings out. SAN names come from the payload move list so no
// analysis code is needed.
export function mergeHintAnalysis(
  state: GameState,
  moves: readonly LegalMoveInfo[],
  inputs: ServerHintInputs,
  maiaRating: number,
): {
  stockfishHint: string | null;
  maiaHint: string | null;
  hintEval: GameState["hintEval"];
  whiteVerdict: string | null;
  blackVerdict: string | null;
  fetched: boolean;
} {
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  let { stockfishHint, maiaHint, hintEval, whiteVerdict, blackVerdict } = state;
  let fetched = false;
  if (state.showStockfishHints && inputs.stockfish !== null && inputs.stockfish.score !== null) {
    const words = describeEval(inputs.stockfish.score, state.turn === "white" ? "w" : "b");
    const previous =
      state.hintEval !== null && state.hintEval.fen !== fen ? state.hintEval.score : null;
    const verdict = moveVerdict(moveEvalLoss(previous, inputs.stockfish.score));
    if (verdict !== null && state.lastMoveSan !== null) {
      const mover = state.turn === "white" ? "black" : "white";
      const sentence = `${capitalize(mover)} ${state.lastMoveSan}: ${verdict}`;
      if (mover === "white") whiteVerdict = sentence;
      else blackVerdict = sentence;
    }
    const best = inputs.stockfish.best;
    const bestSan =
      best === null
        ? null
        : (sanForMove(moves, best.from, best.to) ??
          `${best.from}${best.to}${best.promotion ?? ""}`);
    const parts: string[] = [];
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
    if (top !== undefined) {
      // top.move is the full UCI (promotion included when present).
      const san = sanForMove(moves, top.from, top.to) ?? top.move;
      const percent = Math.round(top.probability * 100);
      maiaHint = `${capitalize(maiaFrequencyWord(top.probability))} players at ${maiaRating} play ${san} (${percent}%)`;
      fetched = true;
    }
  }
  return { stockfishHint, maiaHint, hintEval, whiteVerdict, blackVerdict, fetched };
}

// REQ: engine_hints - refresh the toggleable engine hint rows through the
// browser worker engines. Stale answers (wrong fen) are ignored and engine
// failures keep the previous strings.
export async function refreshEngineHints(
  state: GameState,
  moves: readonly LegalMoveInfo[],
  deps: EngineHintDeps,
  onProgress?: AnalyseProgress,
): Promise<GameState> {
  if ((!state.showStockfishHints && !state.showMaiaHints) || state.status !== "playing") {
    return state;
  }
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  if (state.hintFen === fen) return state;
  let stockfish: ServerHintInputs["stockfish"] = null;
  let stockfishDown = false;
  if (state.showStockfishHints && deps.stockfish) {
    try {
      // Analysis always runs at full strength: Skill Level and Elo limits
      // deliberately weaken and randomise play, which would make both the
      // verdict baseline and the recommended move unreliable.
      const analysis = await deps.stockfish.analyse(
        fen,
        {
          skill: 20,
          multipv: 1,
          depth: 12,
        },
        onProgress,
      );
      if (analysis.fen === fen && analysis.score !== null) {
        stockfish = { score: analysis.score, best: analysis.best };
      }
    } catch {
      // Keep the previous hint strings when the engine fails, but say so
      // when there is nothing to keep.
      if (state.stockfishHint === null) stockfishDown = true;
      console.warn("stockfish hint refresh failed");
    }
  }
  let maia: ServerHintInputs["maia"] = null;
  let maiaDown = false;
  if (state.showMaiaHints && deps.maia) {
    try {
      const rating = deps.maiaRating ?? state.maiaRating;
      const analysis = await deps.maia.analyse(fen, { elo: rating, multipv: 3 });
      if (analysis.fen === fen) {
        maia = {
          probs: analysis.moveProbs.map((scored) => ({
            move: `${scored.move.from}${scored.move.to}${scored.move.promotion ?? ""}`,
            from: scored.move.from,
            to: scored.move.to,
            promotion: scored.move.promotion,
            probability: scored.probability,
          })),
        };
      }
    } catch {
      if (state.maiaHint === null) maiaDown = true;
      console.warn("maia hint refresh failed");
    }
  }
  const merged = mergeHintAnalysis(
    state,
    moves,
    { stockfish, maia },
    deps.maiaRating ?? state.maiaRating,
  );
  // A hint answer always arrives after the move animation played: never
  // replay it when the rows render. Only advance hintFen on an answer so a
  // failure retries instead of going quiet.
  return {
    ...state,
    stockfishHint: stockfishDown ? "Stockfish is unavailable right now" : merged.stockfishHint,
    maiaHint: maiaDown ? "Maia is unavailable right now" : merged.maiaHint,
    hintFen: merged.fetched ? fen : state.hintFen,
    hintEval: merged.hintEval,
    whiteVerdict: merged.whiteVerdict,
    blackVerdict: merged.blackVerdict,
    animation: null,
  };
}

// REQ: eval_graph - white-perspective eval points, one per analysed
// position, for the sparkline above the board. Mate is pegged past the
// centipawn clamp; positions without a fresh analysis leave gaps.
export const EVAL_GRAPH_CLAMP = 1000;
export const EVAL_GRAPH_MATE = 1200;

export function graphValueForScore(score: EngineScore | null, turn: Color): number | null {
  if (score === null) return null;
  if (score.mate !== null) {
    const sign = score.mate > 0 ? 1 : -1;
    return (turn === "white" ? sign : -sign) * EVAL_GRAPH_MATE;
  }
  const value = turn === "white" ? score.cp : -score.cp;
  return Math.min(EVAL_GRAPH_CLAMP, Math.max(-EVAL_GRAPH_CLAMP, value));
}

export function evalGraphPoints(state: GameState): (number | null)[] {
  // REQ: eval_graph - from the human player's point of view against the
  // computer (up is good for you), else White's.
  const perspective: Color = state.mode === "vs-computer" ? state.humanColor : "white";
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

// REQ: eval_graph - the server owns positions and clears per-position
// hint data on every action, so the client journals fen->score itself for
// the sparkline. Snapshots without a journal entry leave gaps, exactly
// like positions without a fresh analysis.
export type EvalJournal = Map<string, EngineScore>;

const EVAL_JOURNAL_KEY = "chess-eval-journal-v1";
const EVAL_JOURNAL_MAX = 200;

export function recordEval(journal: EvalJournal, fen: string, score: EngineScore | null): void {
  if (score === null) return;
  if (journal.size >= EVAL_JOURNAL_MAX) {
    const oldest = journal.keys().next();
    if (!oldest.done) journal.delete(oldest.value);
  }
  journal.set(fen, score);
}

export function stateWithJournalEvals(state: GameState, journal: EvalJournal): GameState {
  return {
    ...state,
    past: state.past.map((snapshot) => {
      const fen = toFen(
        snapshot.board,
        snapshot.turn,
        snapshot.castlingRights,
        snapshot.enPassantTarget,
      );
      const score = journal.get(fen);
      if (score === undefined) return snapshot;
      return { ...snapshot, hintEval: { fen, score } };
    }),
  };
}

function readJournalEntries(storage: StorageLike): [string, EngineScore][] {
  let raw: string | null;
  try {
    raw = storage.getItem(EVAL_JOURNAL_KEY);
  } catch {
    return [];
  }
  if (raw === null) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const out: [string, EngineScore][] = [];
    for (const entry of data) {
      if (
        !Array.isArray(entry) ||
        typeof entry[0] !== "string" ||
        typeof entry[1] !== "object" ||
        entry[1] === null
      ) {
        continue;
      }
      const score = entry[1] as Record<string, unknown>;
      if (typeof score.cp !== "number") continue;
      if (score.mate !== null && typeof score.mate !== "number") continue;
      out.push([entry[0], { cp: score.cp, mate: score.mate as number | null }]);
    }
    return out;
  } catch {
    return [];
  }
}

// REQ: eval_graph - the journal survives reloads so the sparkline keeps
// every position analysed in earlier sessions too. A missing or corrupt
// journal starts empty instead of failing the boot.
export function loadEvalJournal(storage: StorageLike | null | undefined): EvalJournal {
  if (storage === null || storage === undefined) return new Map();
  return new Map(readJournalEntries(storage).slice(-EVAL_JOURNAL_MAX));
}

export function saveEvalJournal(
  storage: StorageLike | null | undefined,
  journal: EvalJournal,
): void {
  if (storage === null || storage === undefined) return;
  try {
    storage.setItem(EVAL_JOURNAL_KEY, JSON.stringify([...journal.entries()].slice(-EVAL_JOURNAL_MAX)));
  } catch {
    // Storage unavailable: the journal lives only in memory.
  }
}
