/** Attach an engine evaluation to a copy of the facts. Pure, no I/O. */
export function withEngineEval(facts, evaluation) {
    const stockfish = {
        depth: evaluation.depth,
        cp: evaluation.cp,
        pv: [...evaluation.pv],
    };
    return { ...facts, stockfish };
}
/** Placeholder provider used until a real engine is wired in. */
export function noEngine() {
    return null;
}
