# Open issues

- Coach `fake`-flag tests fail when `LLM_API_KEY` is set in the environment.
  Affected: `tests/server_feedback.test.js` ("comments the player's move
  without any current-position facts") and `tests/server_hint.test.js`
  ("serves level 1 and 2 with different prompts and separate caches").
  Impact: 2 of 657 tests fail. Tried: ran both tests on unmodified `HEAD`
  in this same environment (key set) — same failure, so
  it is not caused by the gold-logo change. Likely cause: `beforeEach`
  creates the store (which resolves the coach provider while the key is
  still set) before deleting `process.env.LLM_API_KEY`, so the provider is
  not `fake`. Would be solved by resolving the provider per request or
  clearing the env before store creation in the tests.
