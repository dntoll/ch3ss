export const SESSION_ID_KEY = "chess-session-id";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function freshId() {
    const random = globalThis.crypto?.randomUUID;
    if (random)
        return random.call(globalThis.crypto);
    // Non-secure fallback only: prefer crypto.randomUUID above.
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = Math.floor(Math.random() * 16);
        return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
}
// REQ: server_sessions - the id survives reloads via localStorage; a
// missing or corrupt id starts a fresh session instead of failing.
export function ensureSessionId(storage) {
    let id = null;
    try {
        id = storage.getItem(SESSION_ID_KEY);
    }
    catch {
        id = null;
    }
    if (typeof id === "string" && UUID_RE.test(id))
        return id;
    const next = freshId();
    try {
        storage.setItem(SESSION_ID_KEY, next);
    }
    catch {
        // Storage unavailable: the session id lives only in memory.
    }
    return next;
}
async function readSession(response) {
    if (!response.ok)
        return null;
    try {
        const body = (await response.json());
        if (typeof body.id !== "string" || typeof body.state !== "object" || body.state === null) {
            return null;
        }
        return { id: body.id, state: body.state };
    }
    catch {
        return null;
    }
}
// REQ: server_sessions - create the server-side game for this browser.
export async function startServerSession(fetchFn, base = "") {
    try {
        return await readSession(await fetchFn(`${base}/api/sessions`, { method: "POST" }));
    }
    catch {
        return null;
    }
}
// REQ: server_sessions - boot helper: reuse the stored session id while
// the server still knows it, otherwise create a fresh server session and
// store its id. Null means the server is unreachable and the caller boots
// from the local cache instead.
export async function ensureServerSession(fetchFn, storage, base = "") {
    let stored = null;
    try {
        stored = storage.getItem(SESSION_ID_KEY);
    }
    catch {
        stored = null;
    }
    if (typeof stored === "string" && UUID_RE.test(stored)) {
        const existing = await fetchSessionState(fetchFn, stored, base);
        if (existing !== null)
            return existing;
    }
    const created = await startServerSession(fetchFn, base);
    if (created === null)
        return null;
    try {
        storage.setItem(SESSION_ID_KEY, created.id);
    }
    catch {
        // Storage unavailable: the session id lives only in memory.
    }
    return created;
}
// REQ: server_sessions - reload the authoritative position, e.g. after a
// page reload or a reconnect.
export async function fetchSessionState(fetchFn, id, base = "") {
    try {
        return await readSession(await fetchFn(`${base}/api/sessions/${id}`));
    }
    catch {
        return null;
    }
}
// REQ: server_sessions - send one user action (move, undo, redo, new game,
// settings) and receive the complete new position to render.
export async function postSessionAction(fetchFn, id, action, base = "") {
    try {
        return await readSession(await fetchFn(`${base}/api/sessions/${id}/actions`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(action),
        }));
    }
    catch {
        return null;
    }
}
