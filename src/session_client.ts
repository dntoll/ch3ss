// REQ: server_sessions - browser side of server-owned sessions: one
// cryptographic session id per player persisted in localStorage and sent
// with every action. The client holds no game logic here: it posts actions
// and renders the state the server returns. Any failure (network down,
// unknown session, rejected action) resolves to null so the caller keeps
// rendering the last known position.
import type { GameState } from "./controller.ts";
import type { StorageLike } from "./controller.ts";
import type { PositionPayload } from "./position_payload.ts";
import { profileSkillMeta } from "./view.ts";
import type { ProfileView } from "./view.ts";
import { parseFen } from "./analysis/fen.ts";

export const SESSION_ID_KEY = "chess-session-id";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// REQ: player_profile - which help layers and tips were visible when the
// move was played, plus whether a hint had been shown for the
// position. The server turns these into the clean flag; absent means
// nothing was visible.
export interface MoveHelpFlags {
  readonly hints?: boolean;
  readonly smartHints?: boolean;
  readonly showPins?: boolean;
  readonly showHanging?: boolean;
  readonly showThreats?: boolean;
  readonly showOverload?: boolean;
  readonly showStockfishHints?: boolean;
  readonly showMaiaHints?: boolean;
  readonly hoverShown?: boolean;
}

export type ServerAction =
  | {
      readonly type: "move";
      readonly from: string;
      readonly to: string;
      readonly flags?: MoveHelpFlags;
      readonly coachShown?: boolean;
    }
  | { readonly type: "undo" }
  | { readonly type: "redo" }
  | { readonly type: "computerMove" }
  | { readonly type: "resign" }
  | {
      readonly type: "newGame";
      readonly mode?: string;
      readonly humanColor?: string;
      readonly aiLevel?: number;
      readonly opponent?: string;
      readonly maiaRating?: number;
      readonly challenge?: string;
    }
  | {
      readonly type: "settings";
      readonly patch: { readonly aiLevel?: number; readonly opponent?: string; readonly maiaRating?: number };
    };

export interface ServerSession {
  readonly id: string;
  readonly state: GameState;
  // REQ: server_analysis - the render payload for the state's position.
  // Absent only in hand-written fakes; the server always sends it.
  readonly analysis?: PositionPayload | null;
  // REQ: opening_names - the derived opening name for the move history
  // (null when the book is missing or the line left it). Absent only in
  // hand-written fakes; the server always sends it.
  readonly opening?: string | null;
}

export interface ServerEngineScore {
  readonly cp: number;
  readonly mate: number | null;
}

export interface ServerEngineMove {
  readonly from: string;
  readonly to: string;
  readonly promotion?: string;
}

// REQ: stockfish_engine, maia_engine - engine analysis for one position:
// Stockfish score plus best line plus Maia move probabilities.
export interface ServerEngineAnalysis {
  readonly fen: string;
  readonly stockfish: {
    readonly score: ServerEngineScore | null;
    readonly best: ServerEngineMove | null;
    readonly lines: readonly {
      readonly multipv: number;
      readonly depth: number;
      readonly score: ServerEngineScore | null;
      readonly pv: readonly string[];
    }[];
  } | null;
  readonly maia: {
    readonly probs: readonly {
      readonly move: string;
      readonly from: string;
      readonly to: string;
      readonly promotion?: string;
      readonly probability: number;
    }[];
  } | null;
}

// REQ: stockfish_engine, maia_engine - fetch engine analysis for the live
// position. Null means unreachable, rejected, or superseded (a newer
// position arrived first); the caller keeps the last known rows.
export async function fetchEngineAnalysis(
  fetchFn: FetchFn,
  id: string,
  options: { multipv?: number; depth?: number } = {},
  base = "",
): Promise<ServerEngineAnalysis | null> {
  try {
    const response = await fetchFn(`${base}/api/sessions/${id}/engine-analysis`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      fen?: unknown;
      stockfish?: unknown;
      maia?: unknown;
    };
    if (typeof body.fen !== "string") return null;
    return body as ServerEngineAnalysis;
  } catch {
    return null;
  }
}

export type FetchFn = (
  input: string,
  init?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
    readonly cache?: RequestCache;
    readonly signal?: AbortSignal | null;
  },
) => Promise<Response>;

function freshId(): string {
  const random = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID;
  if (random) return random.call(globalThis.crypto);
  // Non-secure fallback only: prefer crypto.randomUUID above.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// REQ: server_sessions - the id survives reloads via localStorage; a
// missing or corrupt id starts a fresh session instead of failing.
export function ensureSessionId(storage: StorageLike): string {
  let id: string | null = null;
  try {
    id = storage.getItem(SESSION_ID_KEY);
  } catch {
    id = null;
  }
  if (typeof id === "string" && UUID_RE.test(id)) return id;
  const next = freshId();
  try {
    storage.setItem(SESSION_ID_KEY, next);
  } catch {
    // Storage unavailable: the session id lives only in memory.
  }
  return next;
}

async function readSession(response: Response): Promise<ServerSession | null> {
  if (!response.ok) return null;
  try {
    const body = (await response.json()) as {
      id?: unknown;
      state?: unknown;
      analysis?: unknown;
      opening?: unknown;
    };
    if (typeof body.id !== "string" || typeof body.state !== "object" || body.state === null) {
      return null;
    }
    return {
      id: body.id,
      state: body.state as GameState,
      analysis: (body.analysis ?? null) as PositionPayload | null,
      opening: typeof body.opening === "string" ? body.opening : null,
    };
  } catch {
    return null;
  }
}

// REQ: server_sessions - create the server-side game for this browser.
export async function startServerSession(
  fetchFn: FetchFn,
  base = "",
): Promise<ServerSession | null> {
  try {
    return await readSession(await fetchFn(`${base}/api/sessions`, { method: "POST" }));
  } catch {
    return null;
  }
}

// REQ: server_sessions - boot helper: reuse the stored session id while
// the server still knows it, otherwise create a fresh server session and
// store its id. Null means the server is unreachable and the caller boots
// from the local cache instead.
export async function ensureServerSession(
  fetchFn: FetchFn,
  storage: StorageLike,
  base = "",
): Promise<ServerSession | null> {
  let stored: string | null = null;
  try {
    stored = storage.getItem(SESSION_ID_KEY);
  } catch {
    stored = null;
  }
  if (typeof stored === "string" && UUID_RE.test(stored)) {
    const existing = await fetchSessionState(fetchFn, stored, base);
    if (existing !== null) return existing;
  }
  const created = await startServerSession(fetchFn, base);
  if (created === null) return null;
  try {
    storage.setItem(SESSION_ID_KEY, created.id);
  } catch {
    // Storage unavailable: the session id lives only in memory.
  }
  return created;
}

// REQ: auto_reload
export async function fetchVersion(
  versionUrl = "/version",
  fetchFn: FetchFn = fetch,
): Promise<string> {
  const response = await fetchFn(versionUrl, { cache: "no-store" });
  const data = (await response.json()) as { version: string };
  return data.version;
}

// REQ: auto_reload
export async function checkForUpdate(
  currentVersion: string | null,
  getVersion: () => Promise<string>,
): Promise<{ changed: boolean; latest: string | null }> {
  try {
    const latest = await getVersion();
    return { changed: currentVersion !== null && latest !== currentVersion, latest };
  } catch {
    return { changed: false, latest: null };
  }
}

export interface UpdateWatcherOptions {
  readonly getVersion: () => Promise<string>;
  readonly onNewVersion: () => void;
  readonly onVersion?: (version: string) => void;
  readonly pollIntervalMs: number;
}

// REQ: auto_reload
export function watchForUpdates(options: UpdateWatcherOptions): () => void {
  let currentVersion: string | null = null;
  let active = true;
  const poll = async (): Promise<void> => {
    if (!active) return;
    const { changed, latest } = await checkForUpdate(currentVersion, options.getVersion);
    if (!active) return;
    if (latest !== null) {
      currentVersion = latest;
      options.onVersion?.(latest);
    }
    if (changed) {
      active = false;
      clearInterval(timer);
      options.onNewVersion();
    }
  };
  const timer = setInterval(poll, options.pollIntervalMs);
  return () => {
    active = false;
    clearInterval(timer);
  };
}

// REQ: server_sessions - reload the authoritative position, e.g. after a
// page reload or a reconnect.
export async function fetchSessionState(
  fetchFn: FetchFn,
  id: string,
  base = "",
): Promise<ServerSession | null> {
  try {
    return await readSession(await fetchFn(`${base}/api/sessions/${id}`));
  } catch {
    return null;
  }
}

// REQ: player_profile - the profile page payload: the /api/profile JSON
// plus the parsed example boards for the view.
export interface ProfileExamplePayload {
  readonly fen: string;
  readonly played: string | null;
  readonly best: string | null;
}

export interface ProfileSkillPayload {
  readonly occasions: number;
  readonly successes: number;
  readonly rate: number | null;
  readonly recentRate: number | null;
  readonly recentN: number;
  readonly examples: readonly ProfileExamplePayload[];
}

export interface ProfileAdaptiveGamePayload {
  readonly level: number;
  readonly result: string;
  readonly reason?: string | null;
  readonly withUndo?: boolean;
  readonly plies: number;
  readonly endedAt: number;
}

export interface ProfileAdaptivePayload {
  readonly games: readonly ProfileAdaptiveGamePayload[];
  readonly anchor: number | null;
  readonly anchorMoves: number;
  readonly adjustment: number;
  readonly nextLevels: { readonly easier: number; readonly even: number; readonly harder: number } | null;
  readonly explanation: readonly string[];
  readonly tooLittleData: boolean;
}

// REQ: profile_history - one cumulative point per game: the rating
// estimate so far (null under 20 moves) and the per-skill shares so far
// (null under 10 occasions). Sparse data stays null, never zero.
export interface ProfileHistoryPointPayload {
  readonly game: number;
  readonly moves: number;
  readonly rating: number | null;
  readonly uncertainty: number | null;
  readonly skills: Record<string, number | null>;
}

export interface ProfileHistoryPayload {
  readonly points: readonly ProfileHistoryPointPayload[];
  readonly skillKeys?: readonly string[];
}

export interface ProfilePayload {
  readonly cleanMoves: number;
  readonly ratingEstimate: {
    readonly rating: number | null;
    readonly uncertainty: number | null;
    readonly moves: number;
  };
  readonly skills: Record<string, ProfileSkillPayload>;
  readonly history?: ProfileHistoryPayload | null;
  readonly adaptive?: ProfileAdaptivePayload | null;
}

const PROFILE_SKILL_ORDER = ["pjassakerhet", "se_hot", "se_materialvinst", "se_matt", "precision"];

// REQ: coach_feedback - the client-side gate mirroring the server: the
// player's own move sits two plies back with the opponent's reply on
// top, or the game ended with the last move. The mover check matters:
// without it the shape also matches the opponent's move answered by the
// player. The server enforces the same rule. Lives here (not in the
// controller) so the thin client bundle stays free of game logic.
export function feedbackTarget(
  state: Pick<GameState, "past" | "turn" | "status" | "lastMoveSan" | "mode" | "humanColor">,
): boolean {
  const past = state.past;
  if (past.length >= 2 && state.lastMoveSan !== null && state.lastMoveSan !== undefined) {
    const mover = past[past.length - 2].turn;
    if (
      past[past.length - 1].turn !== mover &&
      state.turn === mover &&
      (state.mode !== "vs-computer" || mover === state.humanColor)
    ) {
      return true;
    }
  }
  return (
    state.status !== "playing" &&
    past.length >= 1 &&
    state.lastMoveSan !== null &&
    state.lastMoveSan !== undefined
  );
}

// REQ: profile_history - the history rides along with the profile
// payload; payloads without it (old tests, sparse profiles) give no
// graph. Unknown skill keys are dropped so the selector only offers
// known skills.
export function profileHistoryViewOf(
  payload: ProfilePayload,
): ProfileView["history"] {
  const history = payload.history ?? null;
  if (history === null || history === undefined) return null;
  const points = (history.points ?? []).map((point) => ({
    game: point.game,
    moves: point.moves,
    rating: point.rating ?? null,
    uncertainty: point.uncertainty ?? null,
    skills: { ...(point.skills ?? {}) },
  }));
  const known = PROFILE_SKILL_ORDER.filter(
    (key) => (history.skillKeys ?? PROFILE_SKILL_ORDER).includes(key),
  );
  return { points, skillKeys: known };
}

// REQ: adaptive_opponent - the Motståndare section rides along with the
// profile payload and tolerates payloads without it.
export function profileViewOf(payload: ProfilePayload): ProfileView {
  const adaptive = payload.adaptive ?? null;
  return {
    cleanMoves: payload.cleanMoves,
    rating: payload.ratingEstimate.rating,
    uncertainty: payload.ratingEstimate.uncertainty,
    ratingMoves: payload.ratingEstimate.moves,
    history: profileHistoryViewOf(payload),
    adaptive:
      adaptive === null
        ? null
        : {
            games: adaptive.games.map((game) => ({
              level: game.level,
              result: game.result,
              reason: game.reason ?? null,
              withUndo: game.withUndo === true,
            })),
            explanation: adaptive.explanation,
            tooLittleData: adaptive.tooLittleData,
          },
    skills: PROFILE_SKILL_ORDER.map((key) => {
      const meta = profileSkillMeta(key);
      const skill = payload.skills[key];
      return {
        key,
        name: meta.name,
        blurb: meta.blurb,
        occasions: skill?.occasions ?? 0,
        rate: skill?.rate ?? null,
        recentRate: skill?.recentRate ?? null,
        recentN: skill?.recentN ?? 0,
        examples: (skill?.examples ?? []).map((example) => {
          let board = null;
          try {
            board = parseFen(example.fen).board;
          } catch {
            board = null;
          }
          return { board, played: example.played, best: example.best };
        }),
      };
    }),
  };
}

export async function fetchProfilePayload(
  fetchFn: FetchFn = fetch,
): Promise<ProfilePayload | null> {
  try {
    const response = await fetchFn("/api/profile", { cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as ProfilePayload;
  } catch {
    return null;
  }
}

// REQ: server_sessions - send one user action (move, undo, redo, new game,
// settings) and receive the complete new position to render.
export async function postSessionAction(
  fetchFn: FetchFn,
  id: string,
  action: ServerAction,
  base = "",
): Promise<ServerSession | null> {
  try {
    return await readSession(
      await fetchFn(`${base}/api/sessions/${id}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      }),
    );
  } catch {
    return null;
  }
}
