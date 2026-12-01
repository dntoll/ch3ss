# AGENTS.md

Continue with TRUMPET.md for the shared requirements, testing, reporting, and documentation instructions.

Project: chess app.

## Stack and architecture

- Language: TypeScript (strict mode).
- Architecture: MVC.
  - Model: chess state and rules (board, pieces, legal moves, game status).
  - View: rendering only, no game logic.
  - Controller: user input and game flow, mediates Model and View.

## How to work

- Test-first: write a failing test before each behavior change, then implement
  the minimum to pass, then refactor. Run the relevant tests before finishing.
- Clean code: small focused functions, descriptive names, no dead code,
  no duplication, no game logic in the View.

## Requirements

- Every behavior is recorded in requirements.md under a snake_case name
  (e.g. document_requirements).
- Cite the name where it is implemented and tested with a `REQ: <name>`
  comment.
- Every requirement is covered by tests where possible. When a requirement
  cannot be unit-tested, requirements.md records how it is verified instead.
- Requirements are expected to change: when a new or updated requirement
  conflicts with an old one, update the code, tests, and requirements.md
  together so the three stay consistent.
- If a requested change does not make sense, ask the user before changing
  code.

## Commits

- When finishing a job that changes files, commit the changed files with an
  informative message and push to origin.
- Keep .gitignore excluding everything that must not be pushed (dependencies,
  logs, editor and OS files, local env files). Never commit secrets.

## Test reports

- After each local test run, write a UTF-8 JSON report to
  `.trumpet/test-report.json` relative to the repository root, even if tests
  fail. Commit the report to the repository. Use the repository's existing test tools.
Regenerate it with `npm run test:report`, which runs the suite with V8
coverage and rewrites both `tests` and `coverage`; `npm run coverage`
only prints the coverage table without writing the report.
- Set `schemaVersion` to `1`, `commit` to the full Git commit ID checked out
  for the run, and `dirty` to whether the working tree or index contained
  uncommitted changes when the run started.
- In `tests`, map each reported test file path to `"failed"` if any test in
  the file failed, `"passed"` if at least one passed and none failed, or
  `"skipped"` if all tests in the file were skipped.
- In `coverage`, map each measured source file path to an object with integer
  counts `coveredLines` and `totalLines`. Require
  `0 <= coveredLines <= totalLines` and `totalLines > 0`.
- Use repository-relative paths with forward slashes. Omit files with unknown
  results and use an empty object for `tests` or `coverage` if no results of
  that kind are available. Replace the previous report with the current run.
