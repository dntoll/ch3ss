# AGENTS.md

Continue with `.local-tools/trumpet/instructions/contract.md` and the practices in `.local-tools/trumpet/instructions/practices/` for the shared requirements, testing, reporting, and documentation instructions. They follow the running Trumpet version. There is no `TRUMPET.md` in this project.

Project: chess app.

## Stack and architecture

- Language: TypeScript (strict mode).
- Architecture: MVC.
  - Model: chess state and rules (board, pieces, legal moves, game status).
  - View: rendering only, no game logic.
  - Controller: user input and game flow, mediates Model and View.

## How to work

- Read `ENVIRONMENT.md` (the VM environment: sandbox, dev server, Playwright,
  `/tmp` and memory limits) at the start of every session and before using
  the dev server, a browser or large tools. It is not in git; follow it over
  your own assumptions.
- Clean code: small focused functions, descriptive names, no dead code,
  no duplication, no game logic in the View.
- If a requested change does not make sense, ask the user before changing
  code.
- Never download browsers or other large files; use the preinstalled
  tooling (the Playwright browser in `/opt/playwright`, see
  `ENVIRONMENT.md`). When something
  blocks the work, record it in `.trumpet/open-issues.md` instead of
  working around it with downloads.

## Commits

- When finishing a job that changes files, commit the changed files with an
  informative message and push to origin.
- Keep .gitignore excluding everything that must not be pushed (dependencies,
  logs, editor and OS files, local env files). Never commit secrets.

## Test reports

- Format and rules: see `.local-tools/trumpet/instructions/practices/03-test-report.md`
  and `04-line-coverage.md`. Regenerate the report with
  `npm run test:report`; `npm run coverage` only prints the coverage table
  without writing the report.
