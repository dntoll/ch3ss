// REQ: engine_hints - plain-word engine hints computed from facts. Pure
// functions only: the UI renders the returned strings without any chess
// logic of its own, and the same facts feed a future language model.
import type { PositionFacts } from "../analysis/facts.ts";
import type { EngineScore } from "../engines/types.ts";

/** Map a mate score to centipawns: mate in N beats any plain evaluation. */
export function mateToCp(mate: number): number {
  const sign = mate > 0 ? 1 : mate < 0 ? -1 : 0;
  return sign * (100000 - 100 * Math.abs(mate));
}

function sideName(turn: "w" | "b"): string {
  return turn === "w" ? "White" : "Black";
}

function otherName(turn: "w" | "b"): string {
  return turn === "w" ? "Black" : "White";
}

// REQ: engine_hints - sentence-case a mover name for verdict rows.
export function capitalize(word: string): string {
  return word.length === 0 ? word : word[0].toUpperCase() + word.slice(1);
}

/** Evaluation in plain words from the side to move, never just a number. */
export function describeEval(score: EngineScore, turn: "w" | "b"): string {
  if (score.mate !== null) {
    return score.mate > 0
      ? `${sideName(turn)} mates in ${score.mate}`
      : `${otherName(turn)} mates in ${-score.mate}`;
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

function scoreValue(score: EngineScore): number {
  return score.mate === null ? score.cp : mateToCp(score.mate);
}

/**
 * Centipawns the mover gave away: eval before (mover's view) minus eval
 * after converted back to the mover (negated opponent view). Mate-aware
 * through the same mate-to-cp mapping the analysis uses.
 */
export function moveEvalLoss(before: EngineScore | null, after: EngineScore | null): number | null {
  if (before === null || after === null) return null;
  return scoreValue(before) + scoreValue(after);
}

/** Plain-word grade for a move from its centipawn loss. */
export function moveVerdict(loss: number | null): string | null {
  if (loss === null) return null;
  if (loss <= 5) return "best move";
  if (loss <= 50) return "good move";
  if (loss <= 100) return "inaccuracy";
  if (loss <= 250) return "mistake";
  return "blunder";
}

/** MoveFacts stockfish delta: the resulting position valued for the mover. */
export function moveStockfishDelta(
  after: { cp: number; mate: number | null; pv: readonly string[] } | null,
): { cp: number; pv: string[] } | null {
  if (after === null) return null;
  const value = after.mate === null ? after.cp : mateToCp(after.mate);
  return { cp: -value, pv: [...after.pv] };
}

/** Frequency word for a Maia move probability. */
export function maiaFrequencyWord(prob: number): string {
  if (prob >= 0.4) return "most";
  if (prob >= 0.25) return "many";
  if (prob >= 0.1) return "some";
  return "few";
}

/** Attach a Maia evaluation to a copy of the facts. Pure, no I/O. */
export function withMaiaEval(
  facts: PositionFacts,
  rating: number,
  top: readonly { uci: string; prob: number }[],
): PositionFacts {
  return {
    ...facts,
    maia: { rating, top: top.map((move) => ({ ...move })) },
  };
}
