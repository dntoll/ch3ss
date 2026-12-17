// REQ: computer_opponent, engine_opponent - validated parsing of the game
// setup controls. Shared by the server (strict validation) and the client
// (control values). Importing this module pulls in no engine or analysis
// code, so the client bundle can use it freely.
import type { Challenge, OpponentKind } from "./controller.ts";

export type EngineLevel = 1 | 2 | 3 | 4 | 5;

// REQ: computer_opponent
export function parseEngineLevel(value: unknown): EngineLevel {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5 ? value : 3;
}

// REQ: engine_opponent, adaptive_opponent, mixed_opponent
// REQ: coach_game - coach games start from Öva with the coach flag, so
// the removed "coach" opponent falls back to classic like any unknown.
export function parseOpponentKind(value: unknown): OpponentKind {
  return value === "stockfish" || value === "maia" || value === "maia-adaptive" || value === "mixed"
    ? value
    : "classic";
}

// REQ: adaptive_opponent - the challenge setting validates strictly and
// defaults to an even game.
export function parseChallenge(value: unknown): Challenge {
  return value === "easier" || value === "harder" ? value : "even";
}

// REQ: engine_opponent
export function parseMaiaRating(value: unknown): number {
  const rating = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(rating)) return 1500;
  return Math.min(2600, Math.max(600, Math.round(rating)));
}
