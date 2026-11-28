// REQ: engine_interface - Web Worker entry for the js-chess-engine
// opponent. Runs the synchronous engine off the UI thread and speaks the
// shared worker protocol (id+FEN stamped, stop-aware).
import { JsChessEngine } from "./js_engine.ts";
import type { EngineWorkerRequest, EngineWorkerResponse } from "./protocol.ts";

const engine = new JsChessEngine();

interface WorkerScope {
  onmessage: ((event: { data: EngineWorkerRequest }) => void) | null;
  postMessage(message: EngineWorkerResponse): void;
}

const scope = globalThis as unknown as WorkerScope;

scope.onmessage = (event: { data: EngineWorkerRequest }): void => {
  const request = event.data;
  if (request.kind === "stop") {
    engine.stop();
    return;
  }
  void (async (): Promise<void> => {
    try {
      const result =
        request.kind === "bestMove"
          ? await engine.bestMove(request.fen, request.limits)
          : await engine.analyse(request.fen, request.limits);
      scope.postMessage({ id: request.id, ok: true, result });
    } catch (error) {
      scope.postMessage({
        id: request.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  })();
};
