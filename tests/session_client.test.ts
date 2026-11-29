// REQ: server_sessions - the browser side: one cryptographic session id per
// player in localStorage, sent with every action; pure fetch wrappers so
// the client only renders what the server returns.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SESSION_ID_KEY,
  ensureServerSession,
  ensureSessionId,
  fetchSessionState,
  postSessionAction,
  startServerSession,
} from "../src/session_client.ts";
import type { GameState } from "../src/controller.ts";

function makeStorage(initial: Record<string, string> = {}): {
  store: Record<string, string>;
  storage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
} {
  const store: Record<string, string> = { ...initial };
  return {
    store,
    storage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => void (store[k] = v),
      removeItem: (k) => void delete store[k],
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function fakeState(): GameState {
  return { turn: "white", past: [] } as unknown as GameState;
}

describe("server session client", () => {
  it("creates a cryptographic id once and reuses it across reloads", () => {
    const { store, storage } = makeStorage();
    const first = ensureSessionId(storage);
    assert.match(first, UUID);
    assert.equal(store[SESSION_ID_KEY], first);
    assert.equal(ensureSessionId(storage), first);
  });

  it("replaces a missing or corrupt id with a fresh one", () => {
    for (const bad of ["", "not-a-uuid", "123"]) {
      const { store, storage } = makeStorage({ [SESSION_ID_KEY]: bad });
      const id = ensureSessionId(storage);
      assert.match(id, UUID);
      assert.equal(store[SESSION_ID_KEY], id);
    }
  });

  it("creates a session and posts actions with the id in the URL", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchStub = async (url: string, init: RequestInit): Promise<Response> => {
      calls.push({ url, init });
      const id = "123e4567-e89b-42d3-a456-426614174000";
      const body = url.endsWith("/api/sessions")
        ? { id, state: fakeState() }
        : { id, state: { ...fakeState(), turn: "black" } };
      return new Response(JSON.stringify(body), { status: url.endsWith("/api/sessions") ? 201 : 200 });
    };
    const created = await startServerSession(fetchStub as typeof fetch);
    assert.ok(created !== null);
    assert.match(created.id, UUID);
    assert.equal(calls[0].url, "/api/sessions");
    assert.equal(calls[0].init.method, "POST");

    const next = await postSessionAction(fetchStub as typeof fetch, created?.id ?? "", {
      type: "move",
      from: "e2",
      to: "e4",
    });
    assert.ok(next !== null);
    assert.equal(next.state.turn, "black");
    assert.equal(calls[1].url, `/api/sessions/${created.id}/actions`);
    assert.deepEqual(JSON.parse(calls[1].init.body as string), {
      type: "move",
      from: "e2",
      to: "e4",
    });

    const current = await fetchSessionState(fetchStub as typeof fetch, created.id);
    assert.equal(current?.id, "123e4567-e89b-42d3-a456-426614174000");
    assert.equal(calls[2].url, `/api/sessions/${created.id}/actions`.replace("/actions", ""));
  });

  it("returns null when the server cannot be reached", async () => {
    const failing = async (): Promise<Response> => {
      throw new Error("network down");
    };
    assert.equal(await postSessionAction(failing as typeof fetch, "id", { type: "undo" }), null);
    assert.equal(await fetchSessionState(failing as typeof fetch, "id"), null);
  });

  it("reuses a known session id and stores a fresh one after create", async () => {
    const known = "123e4567-e89b-42d3-a456-426614174000";
    const seen: string[] = [];
    const fetchStub = async (url: string): Promise<Response> => {
      seen.push(url);
      if (url === `/api/sessions/${known}`) {
        return new Response(JSON.stringify({ id: known, state: fakeState() }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: known, state: fakeState() }), { status: 201 });
    };
    const { storage } = makeStorage({ [SESSION_ID_KEY]: known });
    const reused = await ensureServerSession(fetchStub as typeof fetch, storage);
    assert.equal(reused?.id, known);
    assert.deepEqual(seen, [`/api/sessions/${known}`]);

    const { storage: freshStorage, store } = makeStorage();
    const created = await ensureServerSession(fetchStub as typeof fetch, freshStorage);
    assert.equal(created?.id, known);
    assert.equal(store[SESSION_ID_KEY], known);
  });

  it("falls back to creating when the stored session is gone", async () => {
    const gone = "123e4567-e89b-42d3-a456-426614174000";
    const fresh = "223e4567-e89b-42d3-a456-426614174001";
    const fetchStub = async (url: string, init?: RequestInit): Promise<Response> => {
      if (init?.method === "POST") {
        return new Response(JSON.stringify({ id: fresh, state: fakeState() }), { status: 201 });
      }
      assert.equal(url, `/api/sessions/${gone}`);
      return new Response(JSON.stringify({ error: "unknown session" }), { status: 404 });
    };
    const { storage, store } = makeStorage({ [SESSION_ID_KEY]: gone });
    const session = await ensureServerSession(fetchStub as typeof fetch, storage);
    assert.equal(session?.id, fresh);
    assert.equal(store[SESSION_ID_KEY], fresh);
  });
});
