# Open issues

- `TMPDIR=$HOME/.cache/tmp` is read-only in this sandbox, so the test
  suite and `test:report` cannot use it for temporary files here. Local
  runs use `TMPDIR=/tmp/chess-tmp` instead; the tests themselves only
  rely on `os.tmpdir()` and are unaffected.
