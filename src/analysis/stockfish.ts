// REQ: smart_analysis - Phase 3 engine hook. No Stockfish is bundled or
// called; this stub defines how a future WASM evaluation plugs into the
// JSON facts without changing the analyzer.
import type { PositionFacts, StockfishEval } from "./facts.ts";

export interface EngineEvaluation {
  depth: number;
  cp: number;
  pv: string[];
}

/** Attach an engine evaluation to a copy of the facts. Pure, no I/O. */
export function withEngineEval(facts: PositionFacts, evaluation: EngineEvaluation): PositionFacts {
  const stockfish: StockfishEval = {
    depth: evaluation.depth,
    cp: evaluation.cp,
    pv: [...evaluation.pv],
  };
  return { ...facts, stockfish };
}

/** Placeholder provider used until a real engine is wired in. */
export function noEngine(): null {
  return null;
}
