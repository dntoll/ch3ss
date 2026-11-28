// REQ: engine_interface - Web Worker entry for the js-chess-engine
// opponent. Runs the synchronous engine off the UI thread and speaks the
// shared worker protocol (id+FEN stamped, stop-aware).
import { JsChessEngine } from "./js_engine.js";
const engine = new JsChessEngine();
const scope = globalThis;
scope.onmessage = (event) => {
    const request = event.data;
    if (request.kind === "stop") {
        engine.stop();
        return;
    }
    void (async () => {
        try {
            const result = request.kind === "bestMove"
                ? await engine.bestMove(request.fen, request.limits)
                : await engine.analyse(request.fen, request.limits);
            scope.postMessage({ id: request.id, ok: true, result });
        }
        catch (error) {
            scope.postMessage({
                id: request.id,
                ok: false,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    })();
};
