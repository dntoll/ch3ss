// REQ: engine_interface - worker message protocol. Every request carries
// a numeric id and the FEN it was computed for; responses echo the id so
// late answers for old positions can be discarded.
import type { EngineLimits } from "./types.ts";

export type EngineWorkerRequestKind = "bestMove" | "analyse" | "stop";

export interface EngineWorkerRequest {
  readonly id: number;
  readonly kind: EngineWorkerRequestKind;
  readonly fen: string;
  readonly limits?: EngineLimits;
}

export type EngineWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: unknown }
  | { readonly id: number; readonly ok: false; readonly error: string };

export function isEngineWorkerResponse(value: unknown): value is EngineWorkerResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== "number") return false;
  if (candidate.ok === true) return "result" in candidate;
  if (candidate.ok === false) return typeof candidate.error === "string";
  return false;
}

/** Minimal message port spoken by browser Workers and test doubles. */
export interface EnginePort {
  postMessage(message: EngineWorkerRequest): void;
  terminate(): void;
  onmessage: ((message: EngineWorkerResponse) => void) | null;
}
