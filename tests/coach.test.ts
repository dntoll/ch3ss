import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fetchSessionFeedback, fetchSessionHint } from "../src/coach.ts";

// REQ: coach_feedback - the client only asks for feedback on a session id
// and tolerates every server failure as "no feedback".
describe("fetchSessionFeedback", () => {
  it("posts an empty body and returns text, fake flag, and debug", async () => {
    let seenUrl = "";
    let seenOptions: { method?: string; body?: string } = {};
    const stub = async (url: string, options: { method?: string; body?: string }) => {
      seenUrl = url;
      seenOptions = options;
      return {
        ok: true,
        json: async () => ({
          text: "Bra spelat!",
          fake: true,
          debug: { prompt: "P", answer: "Bra spelat!", provider: "fake", cached: false },
        }),
      };
    };
    const answer = await fetchSessionFeedback(stub as typeof fetch, "session-id");
    assert.equal(seenUrl, "/api/sessions/session-id/feedback");
    assert.equal(seenOptions.method, "POST");
    assert.deepEqual(JSON.parse(seenOptions.body ?? ""), {});
    assert.equal(answer?.text, "Bra spelat!");
    assert.equal(answer?.fake, true);
    assert.equal(answer?.debug?.prompt, "P");
    assert.equal(answer?.debug?.provider, "fake");
  });

  it("answers null when the server cannot help", async () => {
    const failing = async () => ({ ok: false, json: async () => ({}) });
    assert.equal(await fetchSessionFeedback(failing as unknown as typeof fetch, "id"), null);
    const malformed = async () => ({ ok: true, json: async () => ({}) });
    assert.equal(await fetchSessionFeedback(malformed as unknown as typeof fetch, "id"), null);
    const throwing = async () => {
      throw new Error("down");
    };
    assert.equal(await fetchSessionFeedback(throwing as unknown as typeof fetch, "id"), null);
  });

  it("aborts a hanging server instead of blocking the UI", async () => {
    let aborted = false;
    const hanging = (_url: string, options: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        // Real fetch rejects on abort; the stub must too, or the wait below
        // would hang forever instead of timing out.
        options.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
      });
    assert.equal(await fetchSessionFeedback(hanging as unknown as typeof fetch, "id", "", 10), null);
    assert.equal(aborted, true);
  });
});

// REQ: coach_hint - the client only names the hint level.
describe("fetchSessionHint", () => {
  it("posts the level and returns text, fake flag, and debug", async () => {
    let seenUrl = "";
    let seenOptions: { method?: string; body?: string } = {};
    const stub = async (url: string, options: { method?: string; body?: string }) => {
      seenUrl = url;
      seenOptions = options;
      return {
        ok: true,
        json: async () => ({
          text: "Titta på springaren!",
          fake: false,
          debug: { prompt: "P", answer: "Titta!", provider: "openai-compatible", cached: false },
        }),
      };
    };
    const answer = await fetchSessionHint(stub as typeof fetch, "session-id", 2);
    assert.equal(seenUrl, "/api/sessions/session-id/hint");
    assert.equal(seenOptions.method, "POST");
    assert.deepEqual(JSON.parse(seenOptions.body ?? ""), { level: 2 });
    assert.equal(answer?.text, "Titta på springaren!");
    assert.equal(answer?.fake, false);
    assert.equal(answer?.debug?.provider, "openai-compatible");
  });

  it("answers null when the server cannot help", async () => {
    const failing = async () => ({ ok: false, json: async () => ({}) });
    assert.equal(await fetchSessionHint(failing as unknown as typeof fetch, "id", 1), null);
    const malformed = async () => ({ ok: true, json: async () => ({}) });
    assert.equal(await fetchSessionHint(malformed as unknown as typeof fetch, "id", 1), null);
  });
});
