// REQ: server_sessions - browser side of server-owned sessions: one
// cryptographic session id per player persisted in localStorage and sent
// with every action. The client holds no game logic here: it posts actions
// and renders the state the server returns. Any failure (network down,
// unknown session, rejected action) resolves to null so the caller keeps
// rendering the last known position.
import type { GameState } from "./controller.ts";
import type { StorageLike } from "./controller.ts";
import type { PositionPayload } from "./position_payload.ts";

export const SESSION_ID_KEY = "chess-session-id";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ServerAction =
  | { readonly type: "move"; readonly from: string; readonly to: string }
  | { readonly type: "undo" }
  | { readonly type: "redo" }
  | { readonly type: "computerMove" }
  | {
      readonly type: "newGame";
      readonly mode?: string;
      readonly humanColor?: string;
      readonly aiLevel?: number;
      readonly opponent?: string;
      readonly maiaRating?: number;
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
}

export type FetchFn = (
  input: string,
  init?: { readonly method?: string; readonly headers?: Record<string, string>; readonly body?: string },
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
    };
    if (typeof body.id !== "string" || typeof body.state !== "object" || body.state === null) {
      return null;
    }
    return {
      id: body.id,
      state: body.state as GameState,
      analysis: (body.analysis ?? null) as PositionPayload | null,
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
export async function fetchVersion(versionUrl = "/version"): Promise<string> {
  const response = await fetch(versionUrl, { cache: "no-store" });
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
