# Commit report

## Fas 3 A: återkoppling efter draget (i arbete)

- Coachens automatiska råd per ställning är ersatt av återkoppling efter
  draget: när spelarens drag har besvarats och det är spelarens tur igen
  visar klienten 1–3 svenska meningar om draget (motorns förstaval,
  hängande/sämre skyddat, vad det tillät, om svaret utnyttjade det).
- Läckskydd på servern: återkopplingsprompten byggs bara av ställningen
  före draget, draget och svaret; ett filter (`filterFeedbackFacts`)
  tar bort följder som fortfarande gäller nu, och instruktionen förbjuder
  antydningar om nästa drag. Instruktion, cache (`kind: "feedback"`)
  och loggpost delas inte med tips.
- Återkoppling sätter aldrig `coachShown`: drag förblir rena. Toggeln
  heter nu "Återkoppling efter draget" (`showFeedback`, migrerar gammal
  coach-toggle; saknat fält = av).
- `POST /api/sessions/:id/feedback` (400 utan drag att kommentera, 409
  vid omsprungen analys); gamla `/coach` och `/api/coach` är borttagna.
- Tester: prompt utan läckor (inkl. vinnande slag nu), filterenhetstester,
  endpoint/cache/logg/400/404, klient: rad efter svar, dolt vid fel,
  nästa drag rent, debugvy, migrering. Sviten grön (se testrapporten).
- Återstår i fas 3: B (tipsknapp), C/D (krav, skärmbilder, slutrapport).

## Black-start screenshot captured; TMPDIR entry removed

- `.trumpet/open-issues.md` no longer lists the TMPDIR note: nothing in
  this VM sets `TMPDIR=$HOME/.cache/tmp`, and `ENVIRONMENT.md` already
  documents `/tmp/<project>-tmp` (used as `/tmp/chess-tmp`). That was
  documented behaviour, not an open issue.
- Captured `.trumpet/screenshots/game-black.png` (27 KiB, 1280x800) in
  the preinstalled headless Chromium through the running dev server:
  setup screen, "Play as black", New game. The shot shows the board
  from Black's side (first square `h1`, Black pawns at the bottom) with
  the computer's White opening move already played. Registered as the
  `game-black` view in `.trumpet/views.json` directly after `game`;
  all seven images exist and are far below 8 MiB. The screenshot gap
  from the previous report is resolved, so the open-issues list is now
  empty.
- Also committed the rebuilt `public/js/main.js` bundle (esbuild from
  current sources), which the served page needs for the new orientation
  behavior; no source change in this round.

## New computer game opens from the human's side

- `startNewGame` in `src/controller.ts` now sets the initial board
  orientation to the human color for vs-computer games (Black sees
  Black's point of view immediately, White sees White's) and keeps the
  current orientation for two-player games. `autoFlip` is never enabled
  or changed here; Auto turn still only re-orients after moves.
- The server state already carried this via `startNewGame`, but both
  clients discarded it: `adoptServerState` (reference client) and
  `adoptAnswer` (thin client) reapply the stale local view over every
  server answer. Both new-game handlers now take the server's fresh
  orientation for vs-computer games (and the thin client persists it);
  move/undo/redo adoption is untouched.
- `requirements.md` (`new_game`, `flip_board`) describes the starting
  orientation and keeps Auto turn behavior distinct; `REQ:` cites added
  in implementation and tests.
- New tests: unit coverage in `tests/screens.test.ts` (Black/White from
  either prior view, two-player preserved both ways, `autoFlip` kept),
  local UI in `tests/controller.test.ts`, server action in
  `tests/server_game.test.ts`, server-driven UI in
  `tests/thin_client.test.ts`. One test caught a real test bug during
  development (mode select must be set after boot sync, mirroring the
  existing pattern).
- Verified: `npx tsc --noEmit` clean; full suite 563 passed, 0 failed
  with coverage; `.trumpet/test-report.json` regenerated via
  `npm run test:report` (TMPDIR=/tmp/chess-tmp per open-issues.md).
  No new screen and no component change, so `architecture.json`,
  `views.json` and screenshots are untouched (default game screenshot
  still shows White to move from White's side).
- Remaining: no real-browser screenshot re-capture for the Black
  start view (behavior verified through DOM orientation asserts:
  first square `h1` for Black, `a8` for White).

## Flipped-board move animation mirrored

- Move glides went the wrong way when the board was flipped (black's
  point of view): the translate offset ignored the mirrored display
  coordinates. Fixed by negating dx/dy when flipped; covered by a new
  view test asserting exact keyframes, plus a real-Chromium check
  playing Black with a manually flipped board (e7-e5 glides +128px,
  the reply mirrors correctly).

## Old view saves keep their values without showPreview

- `loadViewPrefs` treated a missing `showPreview` as corrupt and threw
  away the whole setup, re-enabling Pins, Hanging and Smart against the
  user's choice. Missing now means off; the other fields are kept, and
  only a non-boolean value discards the setup. `loadGame` in
  controller.ts already defaulted missing flags to false (confirmed).
- Verified in the real app: an old-format `chess-view-prefs-v1` with
  all tips off survives reload with everything still off and Preview
  unchecked.

## Move animation replays and hover preview borders

- The opponent's last-move glide replayed on every later selection and
  hover: `adoptAnswer` restores the server's `animation`, and the
  undo/redo/new-game renders never cleared it (only move, computer
  reply, hint and coach renders did). Reproduced in real Chromium
  after undo (1 replay on select).
- Fix: each `render()` consumes the flight once (both clients), so no
  later render can replay it; the takeback and redo glides still play
  on their own render. Covered by new takeback tests in
  `tests/controller.test.js` and `tests/thin_client.test.js`, plus the
  existing "animates once" test.
- The red/green square borders are the hover preview's gain/loss
  outlines (`diff-gain`/`diff-lost`), which only render with the
  Preview setting on. Verified in the browser: off by default shows
  no preview outlines while selection and legal-move dots keep
  working; on shows the preview with no animation replay.

## Player profile: preview setting + only new or worse captures count

### A. The hover preview becomes a setting that counts as a tip

- New "Preview" toggle in Settings (Hints group), default off,
  persisted like the other view preferences (`showPreview` in
  `view_prefs.ts`, `GameState`, saves, and both clients).
- With it off, hovering never previews (selection and legal-move dots
  unaffected); toggling clears any lingering preview. `hoverCandidate`
  itself is unchanged so the server payload keeps all previews.
- A move is unclean when the preview was actually shown
  (`hoverShown: true`); setting on without hovering stays clean.
- Migration: rows stored before this rule with `hoverShown: true` are
  set unclean in one idempotent `UPDATE` at profiler startup (27 rows
  on the dev database: "profile migration: 27 shown-hover moves marked
  unclean"); profile rebuilds pick it up automatically.

### B. Piece safety: pre-existing threats do not count

- `pjassakerhet` now compares per square: a capture on a square the
  opponent already threatened does not count unless its SEE grew
  (such positions belong to `se_hot`). Only analysis reads; the filter
  lives in `server/profile.js`, matching squares via legal-move SANs.
- Kxh7 in `r1bqr1k1/p1p2ppB/2p2n2/8/1b6/1PN1Q3/PBP2PPP/2KR2NR b - - 0 1`
  is now a success (Rxd8 already threatened the queen for a net 4;
  taking the bishop nets 3, and nothing new appears), while its
  `se_hot` occasion (Rxd8+ before) is now correctly detected.
- d2-d3 (removing the only defender) still fails: dxc3 grows from
  SEE 2 to 3, so the worsened capture counts.

### Rebuild numbers (dev database)

- Before: 6 clean moves; pjassakerhet 5/6, se_hot 1/4,
  se_materialvinst 3/3, se_matt 0/0, precision 3/6; mean loss 114 cp;
  no Maia rating (old rows lack per-level probabilities).
- Migration marked 27 shown-hover rows unclean (dev-server log).
- After: 0 clean moves, all skills 0/0, mean loss null. The dev
  database keeps growing with dev play (now 36 rows, all unclean).

### Verified

- Full suite: 546 passed, 0 failed (`npm test`); typecheck and esbuild
  clean; dev server active.
- Real Chromium: the new Preview toggle renders off by default;
  hovering a legal target with it off shows no preview while the
  legal-move dots stay; Menu to profile page and back works.
- Six screenshots re-captured at 1280x800 and inspected; each far
  below 8 MiB; no secrets. `views.json` settings text mentions the
  Preview toggle.
- Rebuild output and the Kxh7/dx c3 tag details above.

### Remaining and unverified

- Maia rating against the real engine is still only covered with
  stubbed probabilities.
- The profile screenshot reflects the dev database; reproduce with
  the same database state.
- `TMPDIR=$HOME/.cache/tmp` is read-only in this sandbox (see
  open-issues.md); runs here use `/tmp/chess-tmp`.
