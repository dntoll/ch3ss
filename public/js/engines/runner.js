// REQ: engine_interface - runs any Engine behind a message port (usually a
// Web Worker). Requests are stamped with id+FEN; answers for unknown ids
// (superseded or post-stop) are discarded, never delivered.
import { isEngineWorkerResponse } from "./protocol.js";
import { EngineCancelledError } from "./types.js";
export function wrapBrowserWorker(worker) {
    const port = {
        onmessage: null,
        postMessage: (message) => worker.postMessage(message),
        terminate: () => worker.terminate(),
    };
    worker.onmessage = (event) => {
        port.onmessage?.(event.data);
    };
    return port;
}
export class PortEngine {
    constructor(port, kind) {
        this.nextId = 0;
        this.pending = new Map();
        this.disposed = false;
        this.port = port;
        this.kind = kind;
        port.onmessage = (message) => this.handleMessage(message);
    }
    bestMove(fen, limits) {
        return this.request("bestMove", fen, limits);
    }
    analyse(fen, limits) {
        return this.request("analyse", fen, limits);
    }
    stop() {
        if (this.disposed)
            return;
        this.port.postMessage({ id: 0, kind: "stop", fen: "" });
        this.rejectAll(new EngineCancelledError("stopped"));
    }
    dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        this.rejectAll(new EngineCancelledError("disposed"));
        this.port.onmessage = null;
        this.port.terminate();
    }
    request(kind, fen, limits) {
        if (this.disposed)
            return Promise.reject(new EngineCancelledError("disposed"));
        const id = ++this.nextId;
        let resolve;
        let reject;
        const promise = new Promise((res, rej) => {
            resolve = res;
            reject = rej;
        });
        this.pending.set(id, { resolve: resolve, reject });
        this.port.postMessage({ id, kind, fen, limits });
        return promise;
    }
    handleMessage(message) {
        if (!isEngineWorkerResponse(message))
            return;
        const pending = this.pending.get(message.id);
        if (pending === undefined)
            return;
        this.pending.delete(message.id);
        if (message.ok) {
            pending.resolve(message.result);
        }
        else {
            pending.reject(new Error(message.error));
        }
    }
    rejectAll(reason) {
        for (const [, pending] of this.pending)
            pending.reject(reason);
        this.pending.clear();
    }
}
