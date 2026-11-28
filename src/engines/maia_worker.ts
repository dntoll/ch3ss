// REQ: maia_engine - Web Worker entry for Maia3. Runs the 5M model off the
// UI thread via onnxruntime-web, caches the weights in IndexedDB after the
// first download, and speaks the shared engine protocol (id+FEN stamped).
// A "stop" request needs no reply: PortEngine rejects pending work locally
// and discards late answers by id.
import { InferenceSession, Tensor, env } from "onnxruntime-web/wasm";
import { MAIA_MODEL_URL, MAIA_MODEL_VERSION } from "./maia.ts";
import { createMaiaHandler } from "./maia_handler.ts";
import type { EngineWorkerRequest, EngineWorkerResponse } from "./protocol.ts";

export interface MaiaModelStore {
  get(key: string): Promise<ArrayBuffer | null>;
  put(key: string, data: ArrayBuffer): Promise<void>;
}

export class IndexedDbMaiaStore implements MaiaModelStore {
  private readonly dbName = "maia-models";
  private readonly storeName = "models";

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, 1);
      request.onupgradeneeded = (): void => {
        request.result.createObjectStore(this.storeName);
      };
      request.onsuccess = (): void => resolve(request.result);
      request.onerror = (): void => reject(request.error ?? new Error("IndexedDB open failed"));
    });
  }

  async get(key: string): Promise<ArrayBuffer | null> {
    const db = await this.open();
    try {
      const value = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(this.storeName, "readonly");
        const request = tx.objectStore(this.storeName).get(key);
        request.onsuccess = (): void => resolve(request.result ?? null);
        request.onerror = (): void => reject(request.error ?? new Error("IndexedDB read failed"));
      });
      if (value instanceof ArrayBuffer) return value;
      return null;
    } finally {
      db.close();
    }
  }

  async put(key: string, data: ArrayBuffer): Promise<void> {
    const db = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(this.storeName, "readwrite");
        tx.objectStore(this.storeName).put(data, key);
        tx.oncomplete = (): void => resolve();
        tx.onerror = (): void => reject(tx.error ?? new Error("IndexedDB write failed"));
      });
    } finally {
      db.close();
    }
  }
}

export interface MaiaLoadDeps {
  readonly url?: string;
  readonly version?: string;
  readonly store?: MaiaModelStore;
  readonly fetchImpl?: typeof fetch;
  readonly onProgress?: (loaded: number, total: number | null) => void;
}

export async function loadModelBytes(deps?: MaiaLoadDeps): Promise<ArrayBuffer> {
  const version = deps?.version ?? MAIA_MODEL_VERSION;
  const store = deps?.store ?? new IndexedDbMaiaStore();
  const cached = await store.get(version);
  if (cached !== null && cached.byteLength > 0) return cached;
  const response = await (deps?.fetchImpl ?? fetch)(deps?.url ?? MAIA_MODEL_URL);
  if (!response.ok) throw new Error(`Maia download failed: HTTP ${response.status}`);
  const totalHeader = response.headers.get("content-length");
  const total = totalHeader === null ? null : Number(totalHeader);
  const reader = response.body?.getReader();
  if (reader === undefined || reader === null) {
    const buffer = await response.arrayBuffer();
    deps?.onProgress?.(buffer.byteLength, buffer.byteLength);
    await store.put(version, buffer);
    return buffer;
  }
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    deps?.onProgress?.(loaded, Number.isFinite(total) ? total : null);
  }
  const buffer = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const copy = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  await store.put(version, copy);
  return copy;
}

export interface MaiaProgressMessage {
  readonly kind: "maia-progress";
  readonly id: number;
  readonly loaded: number;
  readonly total: number | null;
}

interface WorkerScope {
  onmessage: ((event: { data: EngineWorkerRequest }) => void) | null;
  postMessage(message: EngineWorkerResponse | MaiaProgressMessage): void;
}

const scope = globalThis as unknown as WorkerScope;

env.wasm.wasmPaths = "/maia/ort/";
env.wasm.numThreads = 1;

let sessionPromise: Promise<InferenceSession> | null = null;

function ensureSession(
  store?: MaiaModelStore,
  onProgress?: (loaded: number, total: number | null) => void,
): Promise<InferenceSession> {
  if (sessionPromise === null) {
    sessionPromise = (async (): Promise<InferenceSession> => {
      const bytes = await loadModelBytes({ store, onProgress });
      return InferenceSession.create(bytes, { executionProviders: ["wasm"] });
    })();
    sessionPromise.catch(() => {
      sessionPromise = null;
    });
  }
  return sessionPromise;
}

const handler = createMaiaHandler(async ({ tokens, elo }) => {
  const session = await ensureSession();
  const elos = new BigInt64Array([BigInt(elo)]);
  const feeds = {
    tokens: new Tensor("float32", tokens, [1, 64, 97]),
    self_elos: new Tensor("int64", elos, [1]),
    oppo_elos: new Tensor("int64", elos, [1]),
  };
  const output = await session.run(feeds);
  const logits = output.logits_move.data;
  if (!(logits instanceof Float32Array)) return Float32Array.from(logits as ArrayLike<number>);
  return logits;
});

scope.onmessage = (event: { data: EngineWorkerRequest }): void => {
  const request = event.data;
  if (request.kind === "stop") return;
  const progress = (loaded: number, total: number | null): void => {
    scope.postMessage({ kind: "maia-progress", id: request.id, loaded, total });
  };
  void ensureSession(undefined, progress)
    .then(() => handler.handle(request))
    .then(
      (result) => scope.postMessage({ id: request.id, ok: true, result }),
      (error: unknown) =>
        scope.postMessage({
          id: request.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
};
