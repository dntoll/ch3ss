// REQ: engine_interface - runs any Engine behind a message port (usually a
// Web Worker). Requests are stamped with id+FEN; answers for unknown ids
// (superseded or post-stop) are discarded, never delivered.
import { isEngineWorkerResponse } from "./protocol.ts";
import type { EnginePort, EngineWorkerRequest, EngineWorkerRequestKind } from "./protocol.ts";
import { EngineCancelledError } from "./types.ts";
import type { BestMoveResult, Engine, EngineAnalysis, EngineKind, EngineLimits } from "./types.ts";

interface Pending {
  resolve: (value: never) => void;
  reject: (reason: unknown) => void;
}

export function wrapBrowserWorker(worker: Worker): EnginePort {
  const port: EnginePort = {
    onmessage: null,
    postMessage: (message: EngineWorkerRequest): void => worker.postMessage(message),
    terminate: (): void => worker.terminate(),
  };
  worker.onmessage = (event: MessageEvent): void => {
    port.onmessage?.(event.data as never);
  };
  return port;
}

export class PortEngine implements Engine {
  readonly kind: EngineKind;
  private readonly port: EnginePort;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  private disposed = false;

  constructor(port: EnginePort, kind: EngineKind) {
    this.port = port;
    this.kind = kind;
    port.onmessage = (message): void => this.handleMessage(message);
  }

  bestMove(fen: string, limits?: EngineLimits): Promise<BestMoveResult> {
    return this.request<BestMoveResult>("bestMove", fen, limits);
  }

  analyse(fen: string, limits?: EngineLimits): Promise<EngineAnalysis> {
    return this.request<EngineAnalysis>("analyse", fen, limits);
  }

  stop(): void {
    if (this.disposed) return;
    this.port.postMessage({ id: 0, kind: "stop", fen: "" });
    this.rejectAll(new EngineCancelledError("stopped"));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rejectAll(new EngineCancelledError("disposed"));
    this.port.onmessage = null;
    this.port.terminate();
  }

  private request<T>(kind: EngineWorkerRequestKind, fen: string, limits?: EngineLimits): Promise<T> {
    if (this.disposed) return Promise.reject(new EngineCancelledError("disposed"));
    const id = ++this.nextId;
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    this.pending.set(id, { resolve: resolve as (value: never) => void, reject });
    this.port.postMessage({ id, kind, fen, limits });
    return promise;
  }

  private handleMessage(message: unknown): void {
    if (!isEngineWorkerResponse(message)) return;
    const pending = this.pending.get(message.id);
    if (pending === undefined) return;
    this.pending.delete(message.id);
    if (message.ok) {
      pending.resolve(message.result as never);
    } else {
      pending.reject(new Error(message.error));
    }
  }

  private rejectAll(reason: unknown): void {
    for (const [, pending] of this.pending) pending.reject(reason);
    this.pending.clear();
  }
}
