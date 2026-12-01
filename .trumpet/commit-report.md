# Commit report

## Player profile: corrections after the phase 2 review

1. Profile page in the real app: the menu button, the "profile" screen,
   `/api/profile` loading and `renderProfile` were only wired in
   `controller.startGame`, but the app boots `startClientGame`. The
   wiring now exists in `client_game.ts`; the payload builder lives in
   `session_client.ts` so both clients share it without pulling engine
   code into the thin bundle. The `controller.startGame` wiring stays:
   seven test files use it. Verified in real Chromium (Menu to profile
   and back) and by a new thin-client test.
2. Rebuild against the real database (6 clean moves): pjassakerhet 5/6
   before and after, se_hot 1/4 to 2/4, se_materialvinst 3/3, se_matt
   0/0, precision 3/6 to 4/6, mean loss unchanged at 114 cp, still no
   Maia rating (old rows have no per-level probabilities). Kxh7
   (r1bqr1k1/p1p2ppB/2p2n2/8/1b6/1PN1Q3/PBP2PPP/2KR2NR b - - 0 1) still
   fails pjassakerhet after the rebuild, correctly: it wins the bishop
   (+3) but leaves Rxd8, which wins queen for rook (net +4); 4 - 3 >= 1.
   Nothing hangs and no mate appears. The same move now succeeds in
   se_hot (net 1 < prior best 4).
3. Lichess check: winning chances live on the -1..1 scale
   (`ui/lib/src/ceval/winningChances.ts`), so the Advice.scala
   thresholds 0.1/0.2/0.3 equal 5/10/15 points — identical to ours. The
   `win_percent.js` comment and requirements.md said 10/20/30 and are
   corrected; no code change.
4. `maiaLevelProbs` returns null when every level fails, so the move
   stays out of the rating instead of counting as a flat vote; covered
   by a new test.
5. Verified Menu to profile page and back in real Chromium; the profile
   screenshot is refreshed in `.trumpet/screenshots/`.
6. requirements.md and the Trumpet reports updated with this change.

## Verified

- Full suite: 546 passed, 0 failed; typecheck and bundle build clean;
  dev server active during the captures.
- Six screenshots re-captured at 1280x800 and inspected: starting
  position, defaults, engine credits, and the profile with
  too-little-data states; each far below 8 MiB, no secrets.
- Rebuild output and the Kxh7 tag details above.

## Remaining and unverified

- Maia rating against the real engine is still only covered with
  stubbed probabilities.
- The profile screenshot reflects the dev database (6 clean moves from
  real play); reproduce with the same database state.
- `TMPDIR=$HOME/.cache/tmp` is read-only in this sandbox (see
  open-issues.md); runs here use `/tmp/chess-tmp`.
- One transient coach cache miss under a coverage run: the background
  profile settled between two identical advice calls and changed the
  profile-fed cache key. Expected per the phase 2 rule; the test now
  settles the queue first.
