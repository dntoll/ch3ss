# AGENTS.md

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
