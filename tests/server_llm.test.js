// REQ: coach_feedback - the model call sits behind a provider interface:
// a flagged fake while no key is configured, otherwise an
// OpenAI-compatible HTTP call. The key never reaches logs or the client.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createProvider } = require("../server/llm.js");

describe("coach provider", () => {
  it("uses the flagged fake without a key", async () => {
    const provider = createProvider({ apiKey: null });
    assert.equal(provider.name, "fake");
    const answer = await provider.complete("Advise me.");
    assert.equal(typeof answer, "string");
    assert.ok(answer.length > 0);
  });

  it("selects the OpenAI-compatible provider with a key", async () => {
    const provider = createProvider({ apiKey: "test-key", apiUrl: "https://example.invalid/v1" });
    assert.equal(provider.name, "openai-compatible");
  });

  it("posts the prompt and returns the model text", async () => {
    const seen = {};
    const fetchStub = async (url, init) => {
      seen.url = url;
      seen.body = JSON.parse(init.body);
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: "Spela lugnt." } }] }),
      };
    };
    const provider = createProvider({
      apiKey: "test-key",
      apiUrl: "https://example.invalid/v1",
      model: "test-model",
      fetchFn: fetchStub,
    });
    assert.equal(await provider.complete("Advise me."), "Spela lugnt.");
    assert.equal(seen.url, "https://example.invalid/v1/chat/completions");
    assert.equal(seen.body.model, "test-model");
    assert.deepEqual(seen.body.messages, [{ role: "user", content: "Advise me." }]);
  });

  it("surfaces provider failures as errors", async () => {
    const failing = async () => {
      throw new Error("network down");
    };
    const provider = createProvider({ apiKey: "k", fetchFn: failing });
    await assert.rejects(provider.complete("hi"), /network down/);
  });
});
