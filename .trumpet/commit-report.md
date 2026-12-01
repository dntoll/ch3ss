# Commit report

## Player profile corrections (A) and phase 2 (B)

- A1: piece safety and threat response now count net material in pawn
  units (best new SEE minus the value of the captured piece). Even
  exchanges succeed, a hanging piece alone never fails, mate in 1 or 2
  always fails.
- A2: background analysis never rewrites `clean`; an undone move stays
  unclean and out of the profile.
- A3: loss measured in Lichess win-chance points (`server/win_percent.js`,
  K = 0.00368208, mates as 100/0, classes at 5/10/15 points). The
  profile precision tag and the coach's last-move verdict share the
  module and always agree. Both cp and win-chance loss stored per move.
- A4: failed SQLite falls back to memory with a warning;
  `/api/profile` reports `storage: sqlite|memory`.
- B1: Maia rating from stored per-move, per-level probabilities (11
  levels, 600-2600 step 200): highest mean log-likelihood, posterior
  uncertainty, move count, no rating under 20 moves. Rebuilds reuse
  stored probabilities.
- B2: profile page (menu: Spelarprofil) with clean moves, rating,
  per-skill rates and the latest failures as small read-only boards;
  sparse skills say too little data.
- B3: `# Spelarprofil` in the coach prompt (rating, strongest/weakest
  skill in plain text, current-position relevance), instructions use the
  profile without inventing, and the cache key includes the profile.

## Trumpet compatibility

- Added `TRUMPET.md`; deduplicated `AGENTS.md` against it (kept only
  project-specific stack, clean-code, commit, and `test:report` notes,
  plus the no-large-downloads rule).
- Added `.trumpet/architecture.json` (12 components, 16 connections).
- Added `.trumpet/views.json` with six screenshots in
  `.trumpet/screenshots/` captured in real Chromium (headless shell,
  1280x800) via `tools/capture_views.cjs`; each PNG verified visually
  and under 8 MiB.
- Fixed the profile page in the real app path: `startClientGame` lacked
  the profile screen wiring (only `startGame` had it); the shared
  payload builder now lives in `session_client.ts` so the thin client
  stays engine-free.

## Verified

- Full suite: 546 passed, 0 failed (`npm test`), plus repeated
  coverage runs. `tsc --noEmit` clean, esbuild bundle rebuilt, dev
  server active.
- Screenshots show the starting position, default setup/settings,
  engine credits, and the profile with too-little-data states.
- Open issues: none (`.trumpet/open-issues.md`).

## Remaining and unverified

- Maia rating against the real engine is only covered with stubbed
  probabilities; a live-engine run was not measured.
- The profile screenshot reflects the dev database (6 clean moves);
  reproduce it with the same database state.
- One transient coach cache miss under a coverage run: the background
  profile settled between two identical advice calls and changed the
  cache key. Expected per the profile-key rule; the test now settles
  the queue first.
