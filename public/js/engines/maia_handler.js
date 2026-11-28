// REQ: maia_engine - request handling for the Maia worker. Pure logic over
// an injected inference function, so the same code paths are unit-tested
// with canned logits and live with the real model. Sampling follows the
// official score_moves: temperature <= 0 plays the argmax, otherwise a
// temperature-scaled draw; analysis reports raw softmax top-k.
import { MAIA_DEFAULT_TEMPERATURE, MAIA_DEFAULT_TOP_K } from "./maia.js";
import { decodeMaiaMove, encodeMaiaInput, firstPlayableUci, getAllPossibleMoves, } from "./maia_encode.js";
import { clampElo, sampleFromLogits, topMoves } from "./maia_policy.js";
function toEngineMove(uci) {
    if (uci.length > 4)
        return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
    return { from: uci.slice(0, 2), to: uci.slice(2, 4) };
}
export function createMaiaHandler(infer, options) {
    const vocabulary = options?.vocabulary ?? getAllPossibleMoves();
    const random = options?.random ?? Math.random;
    return {
        async handle(request) {
            const limits = request.limits ?? {};
            const elo = clampElo(limits.elo ?? 1500);
            const { tokens, legalMask } = encodeMaiaInput(request.fen, vocabulary);
            if (legalMask.length === 0) {
                if (request.kind === "bestMove")
                    return { id: request.id, fen: request.fen, move: null };
                return {
                    id: request.id,
                    fen: request.fen,
                    best: null,
                    score: null,
                    depth: null,
                    pv: [],
                    moveProbs: [],
                };
            }
            const logits = await infer({ tokens, elo });
            if (logits.length !== vocabulary.length) {
                throw new Error(`Maia returned ${logits.length} logits, expected ${vocabulary.length}`);
            }
            const blackToMove = request.fen.trim().split(/\s+/)[1] === "b";
            if (request.kind === "bestMove") {
                const temperature = limits.temperature ?? MAIA_DEFAULT_TEMPERATURE;
                const index = sampleFromLogits(logits, legalMask, temperature, random);
                const ranked = topMoves(logits, legalMask, legalMask.length);
                const candidates = [
                    { uci: decodeMaiaMove(index, blackToMove, vocabulary) },
                    ...ranked.map((move) => ({ uci: decodeMaiaMove(move.index, blackToMove, vocabulary) })),
                ];
                const uci = firstPlayableUci(candidates, playableSet(request.fen, vocabulary));
                return { id: request.id, fen: request.fen, move: uci === null ? null : toEngineMove(uci) };
            }
            const count = Math.min(Math.max(1, limits.multipv ?? limits.topK ?? MAIA_DEFAULT_TOP_K), legalMask.length);
            const moveProbs = topMoves(logits, legalMask, count).map((move) => ({
                move: toEngineMove(decodeMaiaMove(move.index, blackToMove, vocabulary)),
                probability: move.prob,
            }));
            const ranked = topMoves(logits, legalMask, legalMask.length).map((move) => decodeMaiaMove(move.index, blackToMove, vocabulary));
            const playable = firstPlayableUci(ranked.map((uci) => ({ uci })), playableSet(request.fen, vocabulary));
            return {
                id: request.id,
                fen: request.fen,
                best: playable === null ? null : toEngineMove(playable),
                score: null,
                depth: null,
                pv: [],
                moveProbs,
            };
        },
    };
}
function playableSet(fen, vocabulary) {
    const { legalMask } = encodeMaiaInput(fen, vocabulary);
    const active = fen.trim().split(/\s+/)[1] === "b";
    const out = new Set();
    for (const index of legalMask) {
        const uci = decodeMaiaMove(index, active, vocabulary);
        if (uci.length === 5 && uci[4] !== "q")
            continue;
        out.add(uci);
    }
    return out;
}
