// REQ: server_sessions - browser side of server-owned sessions: one
// cryptographic session id per player persisted in localStorage and sent
// with every action. The client holds no game logic here: it posts actions
// and renders the state the server returns. Any failure (network down,
// unknown session, rejected action) resolves to null so the caller keeps
// rendering the last known position.
import { APP_BASE } from "./app_base.ts";
import type { GameState } from "./controller.ts";
import type { StorageLike } from "./controller.ts";
import type { PositionPayload } from "./position_payload.ts";
import { profileSkillMeta } from "./view.ts";
import type {
  ProfileOpeningFamilyView,
  ProfileOpeningKindView,
  ProfileOpeningSplitView,
  ProfileOpeningStatView,
  ProfileOpeningsView,
  ProfileView,
} from "./view.ts";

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
  // REQ: coach_pause - a paused coach game asks for the silent
  // engine/book reply: no wait, no model calls, shown advice kept.
  | { readonly type: "computerMove"; readonly silent?: boolean }
  // REQ: coach_game - the first loading step: the comment on the
  // player's move, kept on screen when the reply loads second.
  | { readonly type: "coachComment" }
  | { readonly type: "resign" }
  | {
      readonly type: "newGame";
      readonly mode?: string;
      readonly humanColor?: string;
      readonly aiLevel?: number;
      readonly opponent?: string;
      readonly maiaRating?: number;
      readonly challenge?: string;
      // REQ: coach_game - the Öva button starts a training game: the
      // model picks color, opening and moves.
      readonly coach?: boolean;
      // REQ: opening_knowledge - the drill spec for a practice game:
      // which family, which color, whether a deviation ends the drill
      // and whether to play the recommended or the main line.
      readonly practice?: {
        readonly familyId: string;
        readonly color: string;
        readonly mode: string;
        readonly lineSource: string;
      };
    }
  // REQ: opening_knowledge - ending a drill early: the played moves
  // stay recorded, the unplayed rest never counts as misses.
  | { readonly type: "abortPractice" }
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
  base = APP_BASE,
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
  base = APP_BASE,
): Promise<ServerSession | null> {
  try {
    return await readSession(await fetchFn(`${base}/api/sessions`, { method: "POST" }));
  } catch {
    return null;
  }
}

// REQ: storage_banner - the two boot banners. Blocked browser storage
// (denied cookies, private mode) must never look like a server outage:
// the server text stays reserved for actual request failures, while the
// storage text tells the player to allow storage or leave private mode.
export const SERVER_OFFLINE_TEXT =
  "Servern svarar inte. Partiet ligger kvar på servern – försöker ansluta igen…";
export const STORAGE_BLOCKED_TEXT =
  "Lagringen är blockerad. Tillåt lagring i webbläsaren eller avsluta privat läge – partiet sparas inte mellan omladdningar.";

// REQ: storage_banner - an in-memory stand-in when browser storage is
// unavailable, so the boot can still reach the server and play.
export function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const store: Record<string, string> = { ...initial };
  return {
    getItem: (key) => (key in store ? store[key] : null),
    setItem: (key, value) => void (store[key] = value),
    removeItem: (key) => void delete store[key],
  };
}

// REQ: storage_banner - probe whether the storage actually persists.
// Accessing the object is not enough: blocked cookies or private mode
// can throw on write while reads still work.
export function isStorageAvailable(storage: StorageLike): boolean {
  const probeKey = "chess-storage-probe";
  try {
    storage.setItem(probeKey, "1");
    storage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

// REQ: storage_banner - which banner the boot shows. A reached server
// with blocked storage names storage; only a failed boot names the
// server. A failed boot with blocked storage still names the server,
// since the game cannot start without it.
export function resolveBootBanner(options: {
  readonly booted: boolean;
  readonly storageAvailable: boolean;
}): "server" | "storage" | null {
  if (options.booted) return options.storageAvailable ? null : "storage";
  return "server";
}

// REQ: server_sessions - boot helper: reuse the stored session id while
// the server still knows it, otherwise create a fresh server session and
// store its id. Null means the server is unreachable and the caller boots
// from the local cache instead.
export async function ensureServerSession(
  fetchFn: FetchFn,
  storage: StorageLike,
  base = APP_BASE,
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
  versionUrl = `${APP_BASE}/version`,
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
  base = APP_BASE,
): Promise<ServerSession | null> {
  try {
    return await readSession(await fetchFn(`${base}/api/sessions/${id}`));
  } catch {
    return null;
  }
}

// REQ: player_profile - the profile page payload: the /api/profile JSON
// as the server sends it.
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
  readonly openings?: ProfileOpeningsPayload | null;
}

// REQ: opening_knowledge - the openings section of the profile
// payload: practice (ovning) and real games (parti) apart, each a
// global total plus one entry per played family. Lines and the
// recommendation ride along for the drill picker; the profile view
// reads only the totals.
export interface ProfileOpeningStatPayload {
  readonly occasions: unknown;
  readonly bookRate: unknown;
  readonly recentBookRate: unknown;
  readonly recentN: unknown;
  readonly avgLossCp: unknown;
}

export interface ProfileOpeningFamilyPayload {
  readonly id: unknown;
  readonly name: unknown;
  readonly white: unknown;
  readonly black: unknown;
  readonly all: unknown;
}

export interface ProfileOpeningKindPayload {
  readonly total: unknown;
  readonly families: unknown;
}

export interface ProfileOpeningsPayload {
  readonly parti: unknown;
  readonly ovning: unknown;
}

// REQ: opening_knowledge - the drill picker data: every book family
// with its line count, and one family with its lines, main line and
// per-color recommendation.
export interface OpeningFamilyListEntry {
  readonly id: string;
  readonly name: string;
  readonly lines: number;
}

export interface OpeningLineEntry {
  readonly key: string;
  readonly eco: string;
  readonly name: string;
  readonly sans: readonly string[];
}

export interface OpeningRecommendation {
  readonly lineKey: string;
  readonly lineName: string;
  readonly reason: string;
}

export interface OpeningFamilyDetail {
  readonly family: { readonly id: string; readonly name: string };
  readonly lines: readonly OpeningLineEntry[];
  readonly mainLine: { readonly lineKey: string; readonly lineName: string } | null;
  readonly recommended: {
    readonly white: OpeningRecommendation | null;
    readonly black: OpeningRecommendation | null;
  };
}

async function readJson(fetchFn: FetchFn, url: string): Promise<unknown> {
  try {
    const response = await fetchFn(url, { cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function fetchOpeningFamilies(
  fetchFn: FetchFn = fetch,
  base = APP_BASE,
): Promise<readonly OpeningFamilyListEntry[] | null> {
  const body = await readJson(fetchFn, `${base}/api/openings/families`);
  if (!Array.isArray(body)) return null;
  const families: OpeningFamilyListEntry[] = [];
  for (const entry of body) {
    if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") return null;
    families.push({ id: entry.id, name: entry.name, lines: typeof entry.lines === "number" ? entry.lines : 0 });
  }
  return families;
}

export async function fetchOpeningFamilyDetail(
  fetchFn: FetchFn,
  familyId: string,
  base = APP_BASE,
): Promise<OpeningFamilyDetail | null> {
  const body = await readJson(fetchFn, `${base}/api/openings/lines?family=${encodeURIComponent(familyId)}`);
  if (!isRecord(body) || !isRecord(body.family) || !Array.isArray(body.lines) || !isRecord(body.recommended)) {
    return null;
  }
  if (typeof body.family.id !== "string" || typeof body.family.name !== "string") return null;
  return body as unknown as OpeningFamilyDetail;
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
// graph. Unknown skill keys are dropped so the checkboxes only offer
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

// REQ: opening_knowledge - the openings trend rides along with the
// profile payload and tolerates old payloads without it. Invalid
// numbers fall back to empty scopes, never to zeros that look
// measured.
function openingStatViewOf(value: unknown): ProfileOpeningStatView {
  const empty: ProfileOpeningStatView = {
    occasions: 0,
    bookRate: null,
    recentBookRate: null,
    recentN: 0,
    avgLossCp: null,
  };
  if (!isRecord(value)) return empty;
  const rate = (key: string): number | null =>
    typeof value[key] === "number" ? (value[key] as number) : null;
  return {
    occasions: typeof value.occasions === "number" ? value.occasions : 0,
    bookRate: rate("bookRate"),
    recentBookRate: rate("recentBookRate"),
    recentN: typeof value.recentN === "number" ? value.recentN : 0,
    avgLossCp: rate("avgLossCp"),
  };
}

function openingSplitViewOf(value: unknown): ProfileOpeningSplitView {
  const empty = openingStatViewOf(null);
  if (!isRecord(value)) return { white: empty, black: empty, all: empty };
  return {
    white: openingStatViewOf(value.white),
    black: openingStatViewOf(value.black),
    all: openingStatViewOf(value.all),
  };
}

function openingKindViewOf(value: unknown): ProfileOpeningKindView {
  const emptyTotal = openingSplitViewOf(null);
  if (!isRecord(value)) return { total: emptyTotal, families: [] };
  const families: ProfileOpeningFamilyView[] = [];
  if (Array.isArray(value.families)) {
    for (const entry of value.families) {
      if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") continue;
      families.push({ id: entry.id, name: entry.name, ...openingSplitViewOf(entry) });
    }
  }
  return { total: openingSplitViewOf(value.total), families };
}

export function profileOpeningsViewOf(payload: ProfilePayload): ProfileOpeningsView | null {
  const openings = payload.openings ?? null;
  if (!isRecord(openings)) return null;
  return { parti: openingKindViewOf(openings.parti), ovning: openingKindViewOf(openings.ovning) };
}

// REQ: adaptive_opponent - the Motståndare section rides along with the
// profile payload and tolerates payloads without it.
export function profileViewOf(payload: ProfilePayload): ProfileView {
  const adaptive = payload.adaptive ?? null;
  return {
    cleanMoves: payload.cleanMoves,
    openings: profileOpeningsViewOf(payload),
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
      };
    }),
  };
}

export async function fetchProfilePayload(
  fetchFn: FetchFn = fetch,
): Promise<ProfilePayload | null> {
  try {
    const response = await fetchFn(`${APP_BASE}/api/profile`, { cache: "no-store" });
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
  base = APP_BASE,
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
