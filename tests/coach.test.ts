import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fetchSessionCoach } from "../src/coach.ts";

// REQ: coach_teacher - the client only asks for advice on a session id and
// tolerates every server failure as "no advice".
describe("fetchSessionCoach", () => {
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
    const answer = await fetchSessionCoach(stub as typeof fetch, "session-id");
    assert.equal(seenUrl, "/api/sessions/session-id/coach");
    assert.equal(seenOptions.method, "POST");
    assert.deepEqual(JSON.parse(seenOptions.body ?? ""), {});
    assert.equal(answer?.text, "Bra spelat!");
    assert.equal(answer?.fake, true);
    assert.equal(answer?.debug?.prompt, "P");
    assert.equal(answer?.debug?.provider, "fake");
  });

  it("answers null when the server cannot help", async () => {
    const failing = async () => ({ ok: false, json: async () => ({}) });
    assert.equal(await fetchSessionCoach(failing as unknown as typeof fetch, "id"), null);
    const malformed = async () => ({ ok: true, json: async () => ({}) });
    assert.equal(await fetchSessionCoach(malformed as unknown as typeof fetch, "id"), null);
    const throwing = async () => {
      throw new Error("down");
    };
    assert.equal(await fetchSessionCoach(throwing as unknown as typeof fetch, "id"), null);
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
    assert.equal(await fetchSessionCoach(hanging as unknown as typeof fetch, "id", "", 10), null);
    assert.equal(aborted, true);
  });
});
