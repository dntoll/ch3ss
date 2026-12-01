# Open issues

- `TMPDIR=$HOME/.cache/tmp` is read-only in this sandbox, so the test
  suite and `test:report` cannot use it for temporary files here. Local
  runs use `TMPDIR=/tmp/chess-tmp` instead; the tests themselves only
  rely on `os.tmpdir()` and are unaffected. Still current: the latest
  `test:report` run used `/tmp/chess-tmp`.
- No real-browser screenshot re-capture for the new Black-start board
  orientation (new computer game as Black). Behavior is verified through
  DOM orientation asserts (first square `h1` for Black, `a8` for White)
  in `tests/controller.test.ts` and `tests/thin_client.test.ts`; no
  screenshot in `.trumpet/screenshots/` covers the Black start view yet.
  No blocker: default screenshots and `views.json` are unchanged and
  still accurate.
