# Commit report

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
