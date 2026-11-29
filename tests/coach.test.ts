import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { coachRequestFor, fetchCoachAdvice } from "../src/coach.ts";
import type { CoachRequest } from "../src/coach.ts";

// REQ: coach_teacher - the client sends a slim facts pick, never the full
// analysis structures, and tolerates every server failure as "no advice".
describe("coach request", () => {
  it("picks exactly the agreed fields", () => {
    const request = coachRequestFor(
      "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
      "b",
      "e4",
      "White e4: good move.",
      null,
    );
    assert.deepEqual(Object.keys(request).sort(), [
      "fen",
      "lastMoveSan",
      "maiaHint",
      "stockfishHint",
      "turn",
    ]);
  });
});

describe("fetchCoachAdvice", () => {
  it("posts JSON and returns the teacher text", async () => {
    let seenUrl = "";
    let seenOptions: { method?: string; body?: string } = {};
    const stub = async (url: string, options: { method?: string; body?: string }) => {
      seenUrl = url;
      seenOptions = options;
      return { ok: true, json: async () => ({ text: "Bra spelat!" }) };
    };
    const request: CoachRequest = coachRequestFor("fen", "w", null, null, null);
    const text = await fetchCoachAdvice(request, stub as typeof fetch);
    assert.equal(seenUrl, "/api/coach");
    assert.equal(seenOptions.method, "POST");
    assert.deepEqual(JSON.parse(seenOptions.body ?? ""), request);
    assert.equal(text, "Bra spelat!");
  });

  it("answers null when the server cannot help", async () => {
    const request: CoachRequest = coachRequestFor("fen", "w", null, null, null);
    const failing = async () => ({ ok: false, json: async () => ({}) });
    assert.equal(await fetchCoachAdvice(request, failing as unknown as typeof fetch), null);
    const malformed = async () => ({ ok: true, json: async () => ({}) });
    assert.equal(await fetchCoachAdvice(request, malformed as unknown as typeof fetch), null);
    const throwing = async () => {
      throw new Error("down");
    };
    assert.equal(await fetchCoachAdvice(request, throwing as unknown as typeof fetch), null);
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
    const request: CoachRequest = coachRequestFor("fen", "w", null, null, null);
    assert.equal(await fetchCoachAdvice(request, hanging as unknown as typeof fetch, 10), null);
    assert.equal(aborted, true);
  });
});
