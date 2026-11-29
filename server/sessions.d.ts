// REQ: server_sessions - types for the plain-JS session store so
// TypeScript callers and tests get checked imports.
import type { GameState } from "../src/controller.ts";
import type { PositionPayload } from "../src/position_payload.ts";

export declare const SESSION_TTL_MS: number;

export interface SessionRecord {
  readonly id: string;
  readonly state: GameState;
  readonly analysis: PositionPayload;
}

export interface SessionStore {
  readonly persistent: boolean;
  create(): Promise<SessionRecord>;
  get(id: string): Promise<SessionRecord | null>;
  applyAction(id: string, action: unknown): Promise<SessionRecord>;
  applyActionNow(id: string, action: unknown): Promise<SessionRecord>;
  sweep(now?: number): number;
  touchForTest(id: string, updatedAt: number): void;
  close(): void;
}

export declare function createStore(dbPath: string): SessionStore;
