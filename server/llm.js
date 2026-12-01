// REQ: coach_feedback - model calls behind a provider interface. Without a
// key the answer is a flagged fake; with LLM_API_KEY set the prompt goes
// to an OpenAI-compatible chat endpoint. The key never reaches logs or
// the client: only the provider name is reported.
const FAKE_ANSWER =
  "Bra spelat! Innan nästa drag, titta en extra gång på vilka rutor dina pjäser kontrollerar.";

function createFakeProvider() {
  return {
    name: "fake",
    complete: async () => FAKE_ANSWER,
  };
}

function createOpenAIProvider({ apiKey, apiUrl, model, fetchFn = globalThis.fetch, timeoutMs = 30000 }) {
  return {
    name: "openai-compatible",
    complete: async (prompt) => {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), timeoutMs);
      try {
        const response = await fetchFn(`${apiUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }] }),
          signal: stop.signal,
        });
        if (!response.ok) throw new Error(`model request failed with status ${response.status}`);
        const data = await response.json();
        const text = data?.choices?.[0]?.message?.content;
        if (typeof text !== "string" || text.length === 0) {
          throw new Error("model returned no text");
        }
        return text;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function createProvider(options = {}) {
  const apiKey = options.apiKey !== undefined ? options.apiKey : process.env.LLM_API_KEY ?? null;
  if (typeof apiKey === "string" && apiKey.length > 0) {
    return createOpenAIProvider({
      apiKey,
      apiUrl: options.apiUrl ?? process.env.LLM_API_URL ?? "https://api.openai.com/v1",
      model: options.model ?? process.env.LLM_MODEL ?? "gpt-4o-mini",
      fetchFn: options.fetchFn,
    });
  }
  return createFakeProvider();
}

module.exports = { FAKE_ANSWER, createFakeProvider, createOpenAIProvider, createProvider };
