# Requirements

Each requirement has a snake_case name. Code and tests cite it with a
`REQ: <name>` comment, so every requirement traces to its implementation
and its tests. Each entry ends with where it is covered; when unit testing
is not possible, the entry records the verification used instead.

## document_requirements

Requirements are documented here, each with a human-readable name that code
and tests cite.

Covered by: tests/requirements.test.js, which loads this file and asserts
every documented name resolves to a `REQ:` cite in code or tests (and that
no cite names an undocumented requirement).

## board_dimensions

The board is 8x8: 8 ranks, 8 files, 64 squares.

Covered by: tests/model.test.ts, tests/view.test.ts.

## starting_position

The page renders the standard chess starting position: 32 pieces, black on
ranks 7-8, white on ranks 1-2, everything else empty.

Covered by: tests/model.test.ts, tests/view.test.ts, tests/controller.test.ts.

## square_shading

Squares alternate light and dark, with a8 light (a1 dark, h1 light).

Covered by: tests/view.test.ts.

## piece_identification

Every rendered piece shows the correct glyph and carries its color and type
as data and as an accessible label.

Covered by: tests/view.test.ts.

## piece_size

Pieces render 25% larger than the base size: `.piece` uses
`font-size: clamp(30px, 7.5vmin, 55px)`. When the red-green control
tint is off the board carries the `roomy` class and the glyphs grow
further (`#board.roomy .piece` at `clamp(38px, 9.5vmin, 68px)`), since
no tint overlay competes for the square.

Covered by: tests/view.test.ts, which asserts styles.css gives `.piece`
the enlarged `font-size` and that renderBoard marks the board `roomy`
exactly when control hints are off.

## board_artwork

The board and the pieces render from the attached artwork: the board
image stays visible as the frame and the tiles around the grid (the grid
squares are transparent, so opaque squares cannot paint over the
artwork), and every piece shows its image from the split piece sheet.
The build reuses the attached images directly: it splits the sheet into
one image per piece (`public/images/pieces/<color>-<type>.png`, white row
first, then black; columns rook, knight, bishop, queen, king, pawn),
splitting columns at the empty gaps between pieces rather than at even
widths, and trims each cell to its visible bounds while clearing hidden
background color noise, so each image holds exactly one centered piece
and scaling never fringes the pieces. When an image loads only the image
draws: the glyph hides behind it, the holder fills exactly its own
square so the image aligns to the square instead of spilling over into
the next one, and the unicode glyphs stay as the fallback when an image
is missing. Today's filled control overlay is kept. The artwork is
served uncached with the client and versions with it, so new art reaches
the browser after a reload.

Covered by: tests/board_art.test.ts. The game view screenshot shows the
artwork instead of a unit test.

## square_tiles

Each tile on the board is a square: every `.square` keeps a 1 / 1
aspect ratio so tile width always equals tile height.

Covered by: tests/view.test.ts, which asserts styles.css gives `.square`
an `aspect-ratio: 1 / 1`.

## piece_moves

The model knows how each piece moves: pawns step forward, double-step from
their starting rank when both squares are free, capture one square
diagonally, and capture en passant (see en_passant); knights jump; bishops,
rooks, and queens slide until blocked; kings step one square and castle
with an unmoved kingside or queenside rook when the squares between are
empty, the king is not in check, and none of its transit squares are
attacked. Moves stay on the board, never pass through pieces, never capture
their own color, capture the enemy by landing on it, and never leave the
mover's king in check. A pawn reaching the far rank promotes to a queen.
Fifty-move rule, threefold repetition, insufficient-material draws, and
promotion choice are out of scope.

Covered by: tests/model.test.ts.

## game_end

The model detects check and whether any legal move exists: check with no
escape is checkmate (the other side wins), and no legal move without check
is stalemate (a draw). The page announces the result, marks the checked
king, and ignores further moves.

Covered by: tests/model.test.ts, tests/controller.test.ts, tests/view.test.ts.

## turn_display

The board frame carries an overlay with whose turn it is, and the row
under the board announces check, checkmate, and stalemate there. The
board itself locks to the top of the page, just under the notch and
status row (safe-area inset) with no gap above it even on pull-down,
while only the rows below scroll past it. Pinch zoom stops on the
board itself (`touch-action: pan-x pan-y`); the rest of the page keeps
its zoom. The offline banner and the adaptive note live under the
board, so nothing pushes the board edge down. The captured rows sit
tight against the frame (3px). The board art is the cropped 1106x1187
image with almost no margin to the golden frame; the board keeps the
image's aspect and the grid padding (top 12.7%, sides and bottom
5%/5%/4.9%) sits exactly over its inner board.

Covered by: tests/view.test.ts, tests/controller.test.ts, tests/thin_client.test.ts.

## mobile_board_layout

On narrow screens the board goes edge to edge (full viewport width)
while the rows below keep their side margin; on large screens the
512px cap stays. An overlay on the frame top shows the player on top
of the board on the left (following the flip: the top color in
two-player games, engine and level or rating against the computer,
truncated with ellipsis on one line and capped to stay clear of the
frame's crest motif) and the bare turn on the right,
in small light text. No check or result text appears in the overlay.
The status row under the board shows only check and the final result
(checkmate, stalemate, resignation) and stays empty — taking no space
— while the game runs. No game logic lives in the view.

Covered by: tests/view.test.ts.

## captured_pieces

Below the board the interface lists the pieces each side has captured,
grouped alike with a slight overlap on contrasting trays (light for
captured black pieces, dark for captured white pieces) so both colors stay
visible, with material scores (pawn 1, knight and bishop 3, rook 5,
queen 9) and the current lead.

Covered by: tests/model.test.ts, tests/view.test.ts, tests/controller.test.ts.

## new_game

A New game button on its own row below the other buttons restarts with the
initial position and white to move, using the mode dropdown
(player-vs-player or which color the human plays against the computer),
and clears the saved game so a reload starts fresh too. When the human
plays Black, the computer opens. Starting a game against the computer
also turns the board to the human's side at once (Black from Black's
point of view, White from White's); a two-player game keeps the current
orientation. The starting orientation never enables or changes Auto turn.

Covered by: tests/controller.test.ts, tests/view.test.ts, tests/thin_client.test.ts, tests/screens.test.ts, tests/server_game.test.ts.

## flip_board

A Turn board button flips the board between White's and Black's point of
view. An Auto turn checkbox next to it re-orients to the side to move after
every move. The orientation choice is saved and restored with the game.
Starting a computer game sets the initial orientation from the human's
side (see new_game); Auto turn still only re-orients after moves.

Covered by: tests/controller.test.ts, tests/view.test.ts, tests/screens.test.ts, tests/thin_client.test.ts, tests/server_game.test.ts.

## computer_opponent

The player can face the computer as White or Black, or two players can
share the board. The mode dropdown chooses player-vs-player or which
color the human plays. The classic computer (js-chess-engine) is computed
on the server (`computerMove` action) and sent to the client; a failed or
illegal suggestion falls back to a random legal move so the game never
stalls. Stockfish and Maia also answer on the server (Skill Level with
capped thinking time, and Maia at a fixed rating of 600–2600). The
engine dropdown offers Classic, Stockfish, Maia with a manual rating,
adaptive Maia, which picks its level from the player profile (see
adaptive_opponent), and Mixed, which pools all three models (see
mixed_opponent). Difficulty is selectable
from level 1 (beginner) to 5 (expert) and defaults to intermediate.
In every computer mode the human moves only their own side: the
opponent's pieces are never selectable, the board stays locked while a
computer reply (including a paused silent reply, see coach_pause) is
pending, and the server rejects a human move action on the computer's
turn as `ILLEGAL` without changing the position. Two-player games are
unaffected.

Covered by: tests/model.test.ts, tests/controller.test.ts, tests/engine.test.ts, tests/server_analysis.test.js, tests/thin_client.test.ts, tests/server_sessions.test.js, tests/coach_pause.test.ts, tests/server_adaptive.test.js, tests/server_coach_history.test.js, tests/server_feedback.test.js, tests/coach_game.test.js.

## board_coordinates

Edge squares carry chess coordinates: rank numbers down the left edge and
file letters along the bottom edge, mirrored correctly when the board is
flipped. The coordinates alternate colors by square in the brown/beige
theme and keep at least 4.5:1 (AA) contrast for the small text against
the measured square colors underneath: light beige on squares showing
the dark artwork, dark brown on squares showing the light artwork
(the transparent grid shows artwork of the opposite shade from the
square's class).

Covered by: tests/view.test.ts.

## en_passant

When an enemy pawn double-steps onto the square beside your pawn, your pawn
may capture it as if it had moved one square: the capture lands on the
passed-over square and removes the double-stepped pawn. The capture is only
available on the very next move.

Covered by: tests/model.test.ts, tests/controller.test.ts.

## select_piece

Clicking one of your own pieces selects it and highlights its legal
destination squares. Clicking another of your pieces moves the selection;
clicking an empty non-target square clears it.

Covered by: tests/controller.test.ts, tests/view.test.ts, tests/thin_client.test.ts.

## control_hints

A Hints checkbox tints the tiles themselves by control: a slight green
tint where you attack, red where the opponent attacks, split half-and-half
where both attack. Against the computer the hints always use the human
player's point of view, even on the computer's turn; in player-vs-player
games they follow the side to move. Each tinted square shows one combined
attacker count below the piece as (own/enemy), zeros included, so (0/2)
means only the opponent attacks there; squares neither side attacks show
nothing. The count itself is neutral dark; only the tile carries color, in
a single green and a single red shade translucent enough to keep light and
dark squares apart.

Covered by: tests/model.test.ts, tests/view.test.ts, tests/controller.test.ts, tests/thin_client.test.ts.

## smart_hints

With Hints on, the tiles show effective attacker counts from the analysis
module (pinned pieces excluded off their pin line, kings barred from
defended squares) instead of raw geometric counts. A Smart toggle
(default on) switches between the two; off restores the classic raw view.

Covered by: tests/view.test.ts, tests/controller.test.ts, tests/thin_client.test.ts.

## hint_layers

Separate toggleable layers mark pin lines (arrows from pinner to target,
solid for absolute pins, dashed for relative ones), hanging pieces, the
enemy's best captures (up to three arrows), and overloaded defenders.
Each layer renders on its own switch, independently of the Hints toggle,
which now controls only the control tints and counts.
Pins and hanging pieces show by default; threats and overload stay off so
at most the counts plus two layers compete for attention.

Covered by: tests/view.test.ts, tests/controller.test.ts, tests/thin_client.test.ts.

## diff_preview

Hovering a legal target while a piece is selected previews that candidate
move: squares flipping control toward the mover are outlined green,
squares losing a defender (or flipping away) in red, newly threatened
squares glow, and opened/closed lines draw as green/red arrows. Moving to
another square updates the preview, and any click clears it. The preview
is a Settings toggle ("Preview"), off by default and persisted like the
other view settings; saves from before the setting existed keep their
values with the preview off (a non-boolean value still discards the
setup). With it off no preview is shown (selection and legal-move dots
are unaffected). A move played after the preview was shown counts as
helped and is not clean for the profile.

Covered by: tests/view.test.ts, tests/controller.test.ts (preview on/off,
switch persistence, old saves default it off), tests/thin_client.test.ts
(flags only when the setting is on), tests/view_prefs.test.ts (setting
round-trips, old saves keep their values).

## move_animation

A moved piece glides from its origin to its destination square in about
180 ms; castling animates both the king and the rook. The animation plays
once per move: the flight is consumed by the render that plays it, so
later selection, hover, hint or takeback renders never replay it.

Covered by: tests/view.test.ts, tests/controller.test.ts, tests/thin_client.test.ts.

## move_piece_ui

Clicking a highlighted legal square moves the selected piece there
(capturing or promoting when applicable), clears the selection, and passes
the turn. White moves first and turns alternate; only the side to move can
be selected.

Covered by: tests/controller.test.ts, tests/view.test.ts, tests/thin_client.test.ts.

## static_server_only

The server serves the client bundle (one `main.js`, see server_analysis),
the page, styles, and the board artwork under `/images` (see
board_artwork), plus a `/version` endpoint reporting the current
client version, the game session API (see server_sessions), the
engine analysis endpoint (see stockfish_engine), and the session
feedback endpoint (see coach_feedback). Apart from the session
game logic, analysis, and engines it holds no game logic. Browser engine
assets (`/stockfish`, `/maia`) are no longer served since phase 3. The
only exceptions are the Trumpet control UI (see trumpet_hosting) and the
managed preview under `/preview` (see trumpet_preview), which are
proxied, not served as static files. All
responses are served uncached so a reloaded client always shows the
newest page, styles, artwork, and scripts.

Covered by: tests/server.test.js, tests/coach.test.js, tests/server_sessions.test.js, tests/server_analysis.test.js, tests/client_bundle.test.js, tests/board_art.test.ts.

## trumpet_hosting

The host keeps the public port and starts Trumpet (`.local-tools/trumpet`)
as a subprocess on loopback (`127.0.0.1:3400`). `/trumpet` redirects to
`/trumpet/`; `/trumpet/` and all subpaths are proxied with path, query,
method, body, `Host`, and `Origin` preserved, before any other route. The
route is unreachable when the backend is down (502). The proxy target
defaults to `127.0.0.1:3400` but follows `TRUMPET_HOST`/`TRUMPET_PORT` when
set, so tests can point it at a port where nothing listens. Trumpet's
`restart` control file (`.trumpet-state/restart-control`) is watched: on
request only the Trumpet subprocess restarts, never the host. Trumpet
paths share the host's private-network protection; Trumpet itself rejects
writes whose `Origin` does not match `Host`. Trumpet runs in its own
process group, so the host stops it when the host itself stops (SIGTERM,
SIGINT, SIGHUP, exit), and a new host stops a Trumpet left behind by an
earlier one (pgid in `.trumpet-state/trumpet.pid`, cwd in the Trumpet
install) before starting its own; otherwise the new Trumpet dies on the
busy port while the old version keeps serving. Verified manually
(SIGTERM and SIGKILL of the host under `node --watch`).

Covered by: tests/server.test.js.

## trumpet_preview

Trumpet's managed preview runs a PR's exact commit next to production.
The production host proxies `/preview` and every subpath to Trumpet
exactly like `/trumpet/` (same target, no redirect: Trumpet answers
`/preview` itself). The app itself can run under a base path: `BASE_PATH`
(e.g. `/preview`) makes the server serve only that prefix, redirect the
bare prefix to prefix + `/`, strip it before routing, and answer 404
outside it; such an instance never starts or proxies Trumpet. With
`TRUMPET_PREVIEW_COMMIT` set, `GET <base>/health` answers that commit as
plain text, which is how Trumpet knows the preview is ready. `HOST` and
`PORT` override `0.0.0.0:3000`. The client builds every server URL from
the page's own directory (`/` → none, `/preview/` → `/preview`), and the
page and stylesheet load their assets relatively, so one bundle works in
both places. `tools/trumpet-preview.sh` is the adapter for Trumpet's
`TRUMPET_PREVIEW_COMMAND`: it links the ignored dependencies
(`node_modules`, `vendor-native`, `data/openings.json`) from the main
checkout, keeps the session, profile and adaptive databases and the coach
log in the preview's own `HOME`, uses the machine's local LLM proxy when
it runs, builds the client and runs the app in the foreground.

Covered by: tests/trumpet_preview.test.js, tests/app_base.test.ts.

## session_persistence

The game position (board, side to move, en passant target) is saved in the
browser after every move and restored on page load, so reloading never loses
the game in progress. A missing or corrupt save starts a fresh game.
Under server sessions (see server_sessions) the server is the store of
record: the production client boots from the fetched session and replays
no local game, while the local save remains the offline boot cache of the
reference client and its tests. View-only setup (toggles, orientation)
persists separately in localStorage and is reapplied over every server
answer.

Covered by: tests/controller.test.ts, tests/server_game.test.ts, tests/thin_client.test.ts.

## server_sessions

Every player owns a server-side game session. A new session is created
with a cryptographic random id (`POST /api/sessions`), which the client
stores in localStorage (`chess-session-id`) and sends with every call;
no login is needed. The server owns the game: position, move history,
undo/redo stacks, and game settings (opponent, level, human color). The
client sends only actions (`move` with from/to squares, `undo`, `redo`,
`newGame` with mode/color/level/opponent/rating, `settings` with
level/opponent/rating patches) and renders the complete position the
server returns; selection, hover, and view-only toggles (hints, layers,
orientation, auto-flip) stay on the client and are reapplied over every
server answer. The server validates everything and answers 404 for
unknown sessions, 400 for malformed actions, and 422 for illegal ones
(illegal move, move after game end, empty undo/redo); a rejected or
unanswered action keeps the board on the last known position. Sessions
persist in SQLite (`data/sessions.db`, one synchronous write per action)
so they survive server restarts, and sessions idle for more than seven
days are deleted (lazily on access plus an hourly sweep). Concurrent
actions in one session are serialised per session id so the position
never corrupts. Analysis and engines still run in the browser in this
phase; the computer's reply is posted as a regular validated move so the
server history never misses a move. Offline boot without a server answer
falls back to the local cache; visible reconnect handling arrives with
robustness (phase 5).

Covered by: tests/server_sessions.test.js (API, validation, persistence,
expiry, serialisation), tests/session_client.test.ts (session id, boot,
action encoding), tests/server_game.test.ts (server-driven play through
startGame, fallback, view preferences, server boot).

## server_analysis

The analysis module runs on the server in Node, unchanged. Every
session answer carries a render payload for its position: all legal
moves with SAN, effective and raw control grids for both colors, pins,
hanging pieces and best-capture arrows and overloads for both colors,
captured pieces, and a hover preview for EVERY legal move, so hovering
stays instant with no further network calls. Payloads are pure functions
of the FEN and cached per position server-side; identical positions
share one computation. The production client (`src/client_game.ts`,
booted from `src/main.ts`) owns no game logic: it posts actions, adopts
the returned position plus payload, maps perspective locally, and keeps
only selection, hover, and view setup on the client. The classic
computer reply is computed on the server (`computerMove`, with random
fallback). The client bundle holds no analysis engine, classic motor,
shared rules, or payload builder — enforced by tests/client_bundle.test.js
— only rendering, session plumbing, the display worker engines (Stockfish
and Maia stay in browser workers until phase 3), and shared codecs.
The reference client (`startGame` in `src/controller.ts`) keeps full
offline play and its integration tests. Without a server answer the page
shows a reconnect notice and retries; visible reconnect handling arrives
with robustness in phase 5.

Bundle sizes (unminified `public/js`, measured with `du -b`): before
652 816 B (initial page load ~349 453 B: controller, model, analysis,
classic engine 147 115 B vendor bundle, plus workers 303 363 B on
demand) → after phase 2: 219 387 B (`main.js` 78 890 B initial load,
−77%, plus the Maia worker 140 497 B on demand), −66% total → after
phase 3: ~51 kB (`main.js` alone, −92% total; ~53 kB after the phase-4
coach debug view), since the worker engines and every engine adapter
left the client graph; the build is one esbuild bundle step. Removed across both phases: all 18 analysis
files, the classic engine (vendor bundle, js worker, play path), the
Maia worker bundle and its onnxruntime-web WASM copy, and every
per-file compiled module now inside the bundle.

Covered by: tests/server_analysis.test.js (payload completeness,
module agreement, refresh, classic reply, rejections), tests/client_bundle.test.js
(no analysis/motor/rules in the client graph), tests/server.test.js (no
analysis files served), tests/thin_client.test.ts (render, post, hover
without network, undo, prefs, new game, screens, fallback, boot gate).

## robustness

Rendering never moves the page: the eval graph and the engine hint rows
keep reserved space once their toggles are on (`graph-on` holds the
36 px SVG height, `hints-on` holds three hint rows), so content arriving
after a move cannot push the board down. A move click clears the
selection and hover preview synchronously for immediate feedback instead
of letting them linger until the server answers.

Covered by: tests/view.test.ts (reserved-space rules), tests/thin_client.test.ts
(hint/graph space classes follow the toggles, immediate selection clear on post).

## auto_reload

The client polls the server version uncached and reloads the page when a
new client version is available. The polled version is shown in the page
footer (a checking placeholder until the first successful poll), the
endpoint sends uncached responses, the server logs its client version on
startup, and poll failures are logged to the console. Because the game is
persisted, the reload resumes the position in progress.

Covered by: tests/controller.test.ts, tests/view.test.ts, tests/server.test.js.

## smart_analysis

A pure analysis module computes chess facts from a position: attackers per
square (raw and effective, pin-aware, with x-ray sliders), pins (absolute
and relative, with lines), static exchange evaluations, effective control
and who wins each square, hanging pieces, null-move threats (checks,
winning captures, forced mates), overloaded defenders, SAN move names, and
per-move diffs against the pre-move position. All output is JSON with
algebraic squares and SAN, no prose.

Design decisions (deviations from the mission spec, kept because the
mandatory FEN expectations take precedence): the per-square attacker
counts use direct effective attackers only, so d4 shows exactly 1 black
attacker (Qd7) even though Rd8 x-rays through it; x-ray sliders join the
SEE exchange once their blocker captures and appear in the line reports.
The square winner is pure SEE on a hypothetical pawn and may be `none`
when neither side profits (d4: 2 white vs 1 black, still `none`).
Modules: `src/analysis/` (squares, fen, san, attacks, pins, xray,
effective, see, control, hanging, threats, overload, analyze, diff,
stockfish stub, index). Verified by: tests/analysis.test.ts, including
the mandatory FEN (e6 pin, f4 SEE -2, d4 counts, d5 pin-break, Ng5/Qxd4+
diff, relative pin, doubled-rook x-ray, early SEE cutoff, king-capture
bar) and a perf test (analyze + all-move diffs of the mandatory position
in ~0.4 s locally, single-move diffs hover-fast at ~8 ms).

Covered by: tests/analysis.test.ts.

## validation_oracles

Independent-oracle validation of move generation and the analysis module:
perft node counts against https://chessprogramming.org/Perft_Results
(startpos, Kiwipete, positions 3-6; promotion-heavy depths use queen-only
counts since our generator promotes to queen only), FEN handling
(capturable-only en passant, corner-rook castling flags), geometric-vs-check
attack agreement, pin-line invariants, null-move threat sets, overload
sets, full diff line/threat sets, and SEE king-recapture cases (a king may
recapture when the first capturer vacated the only defense). The Lichess
puzzle measurement is a separate quality script, not a pass/fail test:
validation/lichess_measure.ts with fixtures under validation/fixtures/.
Full report: validation/REPORT.md.

Covered by: tests/perft.test.ts, tests/analysis.test.ts.

## engine_licenses

The app discloses every chess engine it uses or plans to use: a bundled
MIT LICENSE for our own code, a THIRD_PARTY_LICENSES file recording each
engine's license (Stockfish GPL-3.0, Maia-3 code and weights AGPL-3.0,
maia-platform-frontend GPL-3.0, onnxruntime-node MIT, js-chess-engine MIT)
with links to the official sources, the same source links in the README,
and an in-app About section with a Credits listing of the engines and the
opening book (Lichess chess-openings, CC0-1.0, English names), each with
license and link.
The native Stockfish binary is resolved at runtime (`STOCKFISH_PATH` or
`vendor-native/`, gitignored) and the Maia weights are read from disk;
neither ships in git. The AGPL copyleft on Maia-3 (including network use)
and the GPL copyleft on Stockfish trigger source-offer obligations on
distribution; neither forbids our use, so integration continues.

Covered by: tests/licenses.test.ts (file-existence/content checks, not
unit tests of behavior).

## engine_interface

Every playing and analysis engine sits behind one `Engine` interface
(`src/engines/`): `bestMove(fen, opts)` for play returning a verified
legal move or null, `analyse(fen, opts)` for evaluation (Stockfish fills
score in centipawns plus MultiPV lines; Maia fills per-move
probabilities), plus `stop()` and `dispose()`. The production server
drives the native engines directly (see stockfish_engine, maia_engine);
the Web Worker implementations behind a message port remain for the
offline-capable reference client (`startGame` in `src/controller.ts`):
each request is stamped with id and FEN, answers for unknown ids are
discarded, `stop()` aborts ongoing calculations when the position
changes. The classic js-chess-engine opponent answers on the server
(see server_analysis) instead of through the interface.

Covered by: tests/engines.test.ts (protocol guard, id/FEN stamping,
stale-answer discard, stop/dispose, a real worker-thread round-trip, and
the js-chess-engine adapter returning legal moves).

## stockfish_engine

Stockfish runs natively on the server (Stockfish 17, resolved from
`STOCKFISH_PATH` or `vendor-native/stockfish`, never shipped in git)
through UCI over persistent pipes — no WASM in the client. A small
process pool (`server/stockfish.js`, max 2 processes on this host) bounds
concurrent searches; every search carries thinking-time caps (play uses
the level table below, analysis caps at depth 18 and 30 s) and an abort
path that sends `stop`, consumes the trailing bestmove, and frees the
process for the next search. Levels map game levels to Skill Level with
short thinking time exactly like the retired worker (1: skill 0/50 ms …
5: skill 20/250 ms; parity-tested). Analysis reports mate scores mapped
to centipawns (mate in N beats any plain evaluation) with MultiPV lines
(capped at 5). A search superseded by a newer session position resolves
to 409 instead of stale data. Verified by: tests/server_stockfish.test.js
(scripted-process unit tests for play, MultiPV and mate parsing,
one-process serialisation, abort-and-reuse, level parity, plus live
mate-in-1 and hanging-queen tests against the native binary) and
tests/server_engines.test.js (computerMove and the analysis endpoint
over HTTP, unknown-session 404, superseded-analysis 409).

## maia_engine

Maia3 predicts human moves on the server through onnxruntime-node, using
the exact encoding the verified client version uses: the same
`maia_encode` tokenization (white-perspective (64, 12) frames, eight
history frames, legal mask over the official 4352 vocabulary incl. all
four promotions), the same handler semantics (argmax at temperature 0,
raw softmax top-k for analysis), and the same model file
(`public/maia/maia3-5m.onnx`, 21 348 949 B, read from disk — never
shipped to the browser). Ratings 600-2600 map to the official elo input;
one session is shared and inference calls are serialised. The browser
worker build is retired; the worker sources and their unit tests remain
for the offline-capable reference client. Verified by:
tests/maia_encode.test.ts (exact official tensors and masks on reference
positions, full vocabulary order vs the official data file),
tests/maia_policy.test.ts (softmax, sampling, top-k, elo clamping),
tests/maia.test.ts (handler with canned and live engines) and
tests/server_maia.test.js (node inference on every reference vector:
probs sum to ~1, argmax and top probability match the official
implementation, temperature sampling stays legal, terminal positions
report null).

## engine_opponent

The computer side is answered entirely on the server — classic
synchronously, Stockfish through the native pool (levels map to Skill
Level with capped thinking time), Maia through onnxruntime-node (rating
600-2600, temperature 1, or the adaptive level baked in at game start;
see adaptive_opponent) — playing as White or Black. Every reply is
verified legal before it is applied; a failed or illegal suggestion falls
back to a random legal move so the game never stalls. A superseded
search never lands on a newer position. The Web Worker opponents remain
only in the offline-capable reference client. The choice, rating,
challenge, and hint toggles persist across reloads.

Covered by: tests/opponent.test.ts (limits, parsing, engine replies,
outage handling, persistence), tests/server_engines.test.js (all three
opponents over HTTP), tests/server_stockfish.test.js, tests/server_maia.test.js.

## mixed_opponent

The Mixed opponent pools one reply from every model: one classic move
at the game level, up to three Stockfish MultiPV lines analysed at the
level's Skill Level and thinking time (fast like a play move, not the
full-strength hint analysis), and three Maia moves sampled with
temperature 1 at the game rating. Duplicates collapse on from/to plus
promotion, failed, illegal and missing answers are ignored, and the
reply is picked uniformly among the legal survivors. When only some
models answer, the pick is made among the answers that arrived; when
the pool holds no legal move the reply falls back to a random legal
move so the game never stalls. Mixed is its own choice in the engine
dropdown, accepted by new games and settings patches, and the frame-top
label names both strengths (`Mixed 3/1500`).

Covered by: tests/opponent.test.ts (pooling, dedup, uniform pick,
fallbacks, parsing, limits), tests/server_mixed.test.js (mixed
computerMove, new-game and settings acceptance) and tests/view.test.ts
(the Mixed label).

## engine_hints

Two toggleable hint rows computed from the server analysis endpoint plus
the payload's SAN list, never from UI logic: Stockfish keeps one verdict
per side (White's e4, Black's e5, ...) with the evaluation in plain
words, and always recommends the best next move; Maia names the most
common move at the player's rating with its share. Stockfish analysis
always runs at full strength — Skill Level and Elo limits only weaken
play, never hints. Strings are computed by pure helpers and rendered
as-is.
Enabled rows show an Analyzing placeholder while the answer loads and
name an unavailable engine instead of going quiet, and never replay the
move animation; fetch failures keep previous rows and unanswered searches
time out instead of hanging. Finished answers are cached by FEN on both
sides (late answers land in the cache too, concurrent refreshes share one
call), so undo, redo and reload reuse them instead of refetching, and
applying a late answer never clobbers the live undo history. The worker
fetch path behind the same merge helper remains for the offline-capable
reference client.

Covered by: tests/hints.test.ts (verdicts, plain-word evals, frequency
words, row rendering), tests/opponent.test.ts (hint refresh) and
tests/thin_client.test.ts (server hint rows without worker engines).

## robustness

Sessions are cheap for the server to hold but engine searches are not:
each session id gets at most 120 session-scoped requests per minute
(create is exempt — it carries no id yet); over-budget answers are 429
instead of loading the engines. Searches serialize per session, the
native pool caps concurrent Stockfish processes at 2, every search has a
thinking-time cap, and a superseded search resolves to 409.
The client notices when the server stops answering: any completed HTTP
answer counts as reachable, only a network failure counts as down. In
a yellow banner says so plainly on every screen: the game banner lives
under the board in the game view (so nothing pushes the board edge down)
and a second banner lives at the top level for the menus; both also show
when the first server answer never arrives, and probing continues every
5 s; on
reconnect the page reloads from the server-owned position, so no game is
lost (view setup survives in localStorage). Every client server call
(game actions, engine analysis, tips, feedback, the profile menu and the
version poll) shares the watched fetch, so a failure anywhere raises
both banners wherever the user is. Measured server response
times on this host (2 CPUs, native Stockfish 17, onnxruntime-node;
single samples): new session with render payload ~2 ms, human move with
fresh payload ~260 ms, classic engine reply ~instant, Stockfish level-3
reply with analysis ~0.7 s, engine analysis (MultiPV 3, depth 12)
~0.7 s uncached / ~0 ms on FEN cache hit, full-context coach ~0.4 s
uncached / ~1 ms cached.

Covered by: tests/server_ratelimit.test.js (unit: budget, per-session
isolation, window rollover; HTTP: 429 with body), tests/reconnect.test.ts
(quiet while reachable, down-announce once, background poll, up-reload,
success recovery), tests/thin_client.test.ts (profile and tips go
through the injected fetch so menu and game failures reach the watch),
tests/client_bundle.test.js (no engine code paths
that could stall the client).

## storage_banner

Blocked browser storage (denied cookies or storage, private mode) must
never look like a server outage. The boot probes the storage: when it
is unavailable the client still creates or resumes the server session
with an in-memory id, boots the game from the server answer, and shows
a storage banner naming the remedy (allow storage in the browser or
leave private mode; the game is not saved between reloads). The server
banner text stays reserved for actual request failures: a boot with no
server answer shows only the server text (even when storage is blocked
too, since the game cannot start without the server), and a later
dropped server still raises the server banner over the storage one;
recovering reloads into whichever banner still applies.

Covered by: tests/session_client.test.ts (server reached despite
throwing storage, storage probe, banner choice for both outages,
distinct texts naming storage and private mode).

## coach_feedback

A toggleable feedback row ("Återkoppling efter draget"), rendered as
the first row of the hints box, which sits right below the turn marker
and above the opening name, drill status and eval graph, so the coach
text needs no scroll on mobile. After the player's move, once the opponent has replied and it
is the player's turn again, the client asks for feedback
(`POST /api/sessions/:id/feedback` with an empty body) and the server
comments only the player's latest move in 1-3 Swedish sentences: how
good it was compared with the engine's first choice, what it left
hanging or less defended, what it allowed the opponent, and whether the
reply exploited it. The player's better alternative in the position
before the move may be named, for that is history. The answer never
hints at the next move.
The server builds the whole prompt from session data: the position
before the move, the move with its verdict and consequences, the
opponent's reply with its material gain and whether it exploited the
move, the full move history, and the player's weak skills from the
profile (only skills with at least 10 occasions, never live occasion
notes, which describe the current position). The prompt never contains
client text and never any facts about the current position: no best
move, Maia moves, threats, winning captures, check, mate, hanging
pieces, or current evaluation. A server-side filter drops the move's
consequences that are still true now (naming them would hint at the
next move); only settled consequences reach the model, and the
instructions repeat the ban so a future facts change stays caught.
The model call sits behind a provider interface: a flagged fake answer
until `LLM_API_KEY` is set, otherwise an OpenAI-compatible HTTP call.
Fake answers are visibly marked in the UI (`(demo – no AI key)`).
Every request and answer is appended to `logs/coach.jsonl` with
`kind: "feedback"` (prompt, answer, provider, latency — never the key),
and answers are cached per post-reply position plus history plus level
with the kind in the key, apart from hint answers. A debug view (toggle
in Settings, panel in the game view) shows exactly what the model got
and answered. The toggle persists across games and reloads; old saves
with the coach toggle on get feedback on, and a missing flag stays off
like other new toggles. The feedback itself is transient per position
and refetched once the opponent has replied; it clears on move, undo,
redo, and new game. Shown feedback never marks the move as helped: the
move's `coachShown` flag is set only by a shown hint. Stale answers for
old positions are discarded by FEN comparison, superseded searches
resolve to 409, a position with no player move to comment resolves to
400, failures keep the previous feedback, and a hanging call is aborted
so the UI never blocks. The offline-capable reference client needs a
session id for feedback and otherwise names the missing session.
The prompt states every fact in plain, unambiguous words: evaluations
are normalized to White's perspective and described in words
("liten fördel för svart"), never "the mover", and the side to move
always comes from the FEN. Every move is Swedish SAN with piece name
and squares ("Dh7 (dam d3→h7)"), never LAN. Internal labels never leak:
levels become difficulty words ("svårighetsgrad: lätt"), opponents
become plain text ("klassisk dator", "Stockfish", "Maia (mänsklig
stil)"), and the player's approximate rating is stated outright
("Din ungefärliga rating: 1500"). Engine scores arrive from the side to
move (UCI) and are flipped to White's perspective before they reach the
prompt. The last-move verdict uses the same win-chance classes as the
profile precision tag, so the two always agree. The analysis module is
only read while deriving these facts, never changed.

Covered by: tests/coach_feedback.test.js (prompt contents, no
current-position facts, weak skills only with data and never as live
occasions, leak filter keeps settled consequences and drops live ones,
no internal keys), tests/server_feedback.test.js (endpoint from session
data through stub engines: Swedish verdict and reply, current winning
capture absent from the prompt, cache, kind-tagged log without secrets,
400 with no move to comment or reply pending, 404),
tests/server_llm.test.js (fake vs OpenAI-compatible provider, request
shape, failure), tests/coach.test.js (prompt unit: white-perspective
words, FEN side to move, SAN with piece names, facts, plain-text
labels, and the rnb1k1r1/pp3pp1/3pp3/1P5p/2P4P/P1BQ1N2/5PP1/3RK2R
w K - 0 1 regression: white to move, d3 is a queen, Rg8 unprotected;
Black-to-move score flip; status, material, chances and opponent
threats; a blundered queen as the last move),
tests/coach.test.ts (session feedback fetch, null tolerance, abort),
tests/coach_profile.test.js (feedback cache key changes with the
profile, kind-tagged log, no internal keys),
tests/hints.test.ts (teacher row rendering), tests/opponent.test.ts
(feedback toggle fetches and shows the flagged answer),
tests/thin_client.test.ts (feedback row after the reply, next move
stays clean, failed fetch leaves no row, demo marking, debug view),
tests/view.test.ts (settings group), tests/view_prefs.test.ts
(feedback toggle persists, old coach toggle migrates on, missing
stays off, non-boolean rejected).

## coach_history

The coach sees its own two previous feedback and coach texts from the
same game so it repeats itself less and builds on earlier points. Only
shown, real model texts count: hints never count, and fake and fallback
texts never record, so the history never feeds the same standard
answer back in. Each text is truncated to about 500 characters and
quoted oldest first in its own section at the end of the prompt, with
the latest marked, plus an instruction to avoid repeating the same
points, build on them, and only refer back briefly when it helps. With
no history the section is omitted entirely. The same section feeds
ordinary feedback, the coach-game step 1 comment, and the step 2 reply
choice (which continues the step 1 monolog). The history is part of the
feedback cache key, so the same position with different history never
shares an answer, and it is logged as part of the prompt in
`logs/coach.jsonl` like the other prompt parts. It lives in server
memory per session and resets on restart; undo, redo, new branches,
and new games roll it back to what is actually on the board (each
position holds at most one feedback text and one coach text). No API or
view change: the client only notices less repetition.

Covered by: tests/coach_history.test.js (section contents, order,
truncation, omission when empty, never in hint prompts),
tests/server_coach_history.test.js (two previous texts in later
feedback, undo/redo rollback, empty history in a new game even on the
same moves, fake answers and hints never record, step 1 text in the
step 2 prompt).

## coach_hint

A "Tips" button in the game view, enabled on the player's turn when a
session can answer. One press fetches the general hint about the live
position (`POST /api/sessions/:id/hint` with `{"level": 1}`): a theme
or area to look at, never naming a piece, square, or move. The button
then reads "Mer tips"; pressing it fetches the concrete hint
(`{"level": 2}`), which may name which piece matters or what is
threatened but never reveals the whole move. After level 2 the button
reads "Tips visat" and disables. Each level is its own call with its own
cache entry (position plus history plus level plus hint level) and its
own `kind: "hint"` post in `logs/coach.jsonl`. The server validates the
level (1 or 2) and requires a live game, otherwise 400; the prompt never
contains client text, only the named level. The hint row renders first
in the hints box, above the engine rows; the button, label, and disabled state resync on every render.
Leak protection is structural, like feedback: the prompt facts are
redacted per level before the model sees them. Level 1 gets themes
only (whether a winning capture, mate threat, or opponent threat
exists, plus side to move, status, material, evaluation words, and
the move count) with no SAN, squares, FEN, best line, Maia moves,
recents, or piece-square facts. Level 2 keeps named threats and
hanging pieces but never the best move: no best move, best line,
best detail, Maia moves, engine PVs, or FEN line. The server also
checks the answer: level 1 is rejected on any square (a1–h8) or
castling, level 2 on the best move's target square or SAN in Swedish
or English spelling. A rejection retries once with a sharpened
instruction that names nothing new; a second rejection shows a fixed
general text for the level. Rejected answers are never cached and
never count as shown. A shown hint marks the move as helped: the next
move carries `coachShown: true` and the profiler stores it unclean, so
it feeds no skill. A requested-but-never-shown hint (failure, abort, or
a position change mid-flight) sets nothing and stays clean. The hint
clears after every move, undo, redo, and new game, like the old
transient advice.
Fake answers carry the same demo marking as before
(`(demo – no AI key)`), and the debug view shows prompt and answer for
both feedback and hints. Internal labels never leak: levels become
difficulty words, opponents plain text, the rating stated outright.

Covered by: tests/coach_hint.test.js (level 1 without moves, squares,
or FEN; level 2 without best move, target, FEN, best line, or Maia;
rejection with retry, fallback without caching, best-SAN and
target-square rejection, other squares accepted; shared conventions,
no internal keys),
tests/server_hint.test.js (levels through the session with stub
engines, per-level cache, kind-tagged log without secrets, bad level
and finished game rejected, 404),
tests/coach.test.ts (hint fetch posts the level, null tolerance),
tests/opponent.test.ts (button labels, both levels, next move helped),
tests/thin_client.test.ts (level 1 then 2 rows, failed and aborted
tips stay clean and unshown, shown hint dirties the move),
tests/hints.test.ts (hint row rendering), tests/server_game.test.ts
(move carries flags and coachShown).

## coach_prompt_safety

The coach threat model in one place: `LLM_API_KEY` stays strictly
server-side (used only in `server/llm.js`, never logged, never sent to
the client — the client sees only `text`/`fake`/`debug`), the prompt is
built only from validated server-side session data (move history,
engine analysis, position facts, level, color, opponent), and every
model answer is untrusted until sanitized. The client names only the
hint level (`1` or `2`); no other client field ever reaches the prompt,
and the level itself is validated server-side (anything but 2 means 1).
Sanitizing (`sanitizeAnswer` in `server/coach.js`) applies strict
character rules to every model answer before it is cached, logged, or
returned: no HTML tags, no `<`, `>`, `"` or backticks, no control
characters, single-space whitespace, at most 2000 characters — so the
view can render the text (with clickable square chips parsed from the
sanitized text only) without an injection path. Opening names pass a
strict character set (`safeOpeningName`); anything else becomes
"okänd öppning" in prompts and displayed answers. Only finite ratings
reach the prompt, otherwise "okänd". Prompt debug (the full prompt
text) goes to the client only outside production (`NODE_ENV !==
"production"`); in production the answer carries `debug: null` while
the server-side `logs/coach.jsonl` entry keeps prompt and sanitized
answer as before. Hint and feedback share a strict per-session budget
(20 requests per minute, own limiter in `server.js`) apart from the
general 120-per-minute budget, so model cost cannot be driven up from
outside; over-budget coach calls get 429 before any engine or model
work starts.

Covered by: tests/coach_safety.test.js (sanitizer rules, length cap,
sanitize-before-cache-and-log, opening name allowlist, debug kept in
test and dropped in production, no client body field in the hint
prompt, separate coach rate limit over HTTP).

## last_move_highlight

The from and to squares of the latest move keep a background tint until
the next move or a new game; it survives reload with the saved game. The
tint is a translucent overlay so light and dark squares stay apart, and
it never replays the move animation.

Covered by: tests/last_move.test.ts (tinted squares, tint-over-color rule,
follow/clear/reload behavior).

## menu_screens

The game view no longer holds every control. A main menu offers Start new
game, Continue game (only with a running game), Öva (practice), Settings,
and About; a
setup screen groups side, opponent, level, and rating under labeled
sections ("Who plays" for side; "Computer strength" for opponent, level,
and rating) above the new-game button; menu buttons, titles, and the
version footer use explicit colors with WCAG AA contrast on the dark
page, and a dark color scheme keeps native controls consistent;
settings group their toggles the same way ("Board" for the auto-turn
switch; "Hints" for the hint toggles; "Layers" for pins, hanging,
threats, and overload; "Engine advice" for the Stockfish, Maia, coach,
and coach-debug rows); a practice menu groups one section per exercise
type, starting with the opening drill, so more exercises can be added
without changing the menu structure; menu buttons sit centered on every
menu; about
holds the licenses and credits; the game view keeps the Turn board
button. Every screen except the menu goes back to it. The profile screen
keeps its Menu button at the top, sticky, so the way back stays visible
without scrolling past the profile. Starting a new game
resets the position but keeps every UI preference.

Covered by: tests/screens.test.ts, tests/thin_client.test.ts (initial menu, navigation, continue
visibility, setup starts the game, settings survive new games),
tests/view.test.ts (setup, settings and practice grouping, group styling, menu contrast),
tests/opening_client.test.ts (drill picker in the practice menu),
tests/profile_menu_layout.test.js (profile Menu button at the top, sticky).

## takeback

Undo steps back through every played move to the start, redo steps
forward again, and a new move drops the redo branch. Each position keeps
its calculated engine hints, so moving back needs no recalculation unless
a new path is taken. Against the computer, undo takes back the whole
round so play resumes on the human's turn.

Covered by: tests/takeback.test.ts, tests/thin_client.test.ts, tests/server_game.test.ts (history, undo, redo, branch drop,
cached hints, full-round undo, new-game reset, button wiring).

## eval_graph

A sparkline below the status plots Stockfish's score for every analysed
position so far, from the human player's point of view (up is good for
you). Each move gets ten pixels from the left inside a framed panel;
mates are pegged at the top and bottom, small leads scale up so they
stay visible, and gaps are bridged with a dashed line while every
analysed move keeps its dot. Once the game outgrows the panel the graph
auto-compacts to fit instead of scrolling sideways. It follows undo and
redo through the stored history. Because the server clears per-position hint data on
every action, the clients journal fen->score locally (capped at 200
entries and persisted across reloads) and plot from the journal; moves
never analysed leave gaps.

Covered by: tests/takeback.test.ts (white-perspective mapping, mate
pegging, gaps, svg rendering, saved history), tests/engine_client.test.ts
(journal record/cap/restamp/persistence), tests/thin_client.test.ts and
tests/server_game.test.ts (history dots accumulate across server moves).

## player_profile

Phase 1 of the player profile: collection and skill measurement (no UI
change besides a debug JSON endpoint; the coach is unchanged). The server
records the player's own moves in games against the computer (all
opponents, noting type and level; Maia matters most), one row per move:
playerId ("default"; single player for now), session/game id (session id
plus a game index bumped on every new game), halfmove number, color, FEN
before and after, the move (from/to squares plus SAN), opponent (type,
level, Maia rating), timestamp, think time in ms (server-measured from
when the position became the human's turn), and flags for which help
layers and tips were visible in the position, whether a hint had been
shown before the move, and whether the move was later undone.

A move is clean when no tips or help layers were visible, no hover
preview had been shown, no hint had been shown before the move,
the move was not undone, and it was not played directly after an undo
(afterUndo, set server-side when the pre-move position has a redo
branch: the player has seen the consequence of the undone move).
Stored rows are never changed by this rule. All moves are stored; only
clean moves feed the profile. Aborted games count: every clean move is a
datapoint. Storage is SQLite in data/player_profile.db,
same style as the sessions, surviving restarts.

Tips that dirty a move: Hints (control tints plus attacker counts, with
Smart as its variant), the Pins, Hanging, Threats and Overload layers,
the Stockfish and Maia hint rows, a shown hover preview, and a shown
hint from the Tips button (level 1 or 2). A hint that was requested but
never shown (failure, abort, or a position change mid-flight) keeps the
move clean. Shown post-move feedback never dirties a move: it comments
the move after the fact and sets nothing on it. Only a preview that was
actually shown counts: the Preview
setting being on without any hover stays clean. Rows stored before this
rule are fixed by an idempotent migration at profiler startup. Smart
alone (Hints off) shows nothing and stays clean.

After every clean move the move is queued for background analysis (never
blocking the game): Stockfish before and after (multipv 1, depth 10),
Maia's probability for the played move at every rating level, plus
the analysis module, which is only read, never changed. The analysis only
writes engine answers, losses and tags — never clean: a move undone
while its analysis is still running stays unclean and out of the profile.
Stockfish scores are from the side to move (UCI) and normalised with the
same toWhiteScore as server/coach_facts.js. Each move gets one tag per
skill, {skill, occasion, success, details, FEN, played move, better
move}, plus the eval
loss in centipawns from the mover's perspective, plus the same loss in
Lichess win-chance points (shared server/win_percent.js: K =
0.00368208, mates as 100/0, classes bra/onoggrannhet/misstag/grovt
misstag at 5/10/15 points — the same as Lichess, whose winning chances
live on the -1..1 scale with judgements at 0.1/0.2/0.3):

- pjassakerhet: every move; success means the opponent cannot win more
  material after the move than the move itself won (best new SEE minus
  the value of the captured piece below one pawn unit), and the move
  hands the opponent no mate in 1 or 2. Only captures the move created
  or made worse count: a capture on a square the opponent already
  threatened with at least as high a SEE does not count (those positions
  belong to se_hot). Even exchanges and winning captures succeed; a
  hanging piece alone never fails the move.
- se_hot: the opponent had a winning capture or mate threat before the
  move (analyzePosition(fenBefore).threats); success means the
  opponent's best net win after (best SEE after minus the value of the
  captured piece) is smaller than their best win before with no mate
  remaining, or the net is at most zero.
- se_materialvinst: the mover had a winning capture
  (findThreats(board, mover).captures); success means material was won
  (SEE > 0) or at most half a pawn was lost against the engine's first
  choice (loss <= 50 cp).
- se_matt: mate in 1 or 2 existed for the mover; success means the mating
  move was played, or (mate in 2 only) the mate was kept so every
  opponent reply still allows mate in 1.
- precision: every move with both evaluations; success means under 5
  win-chance points lost, with the shared win-percent classes also used
  by the coach's last-move verdict, so the two always agree.

The profile is built deterministically from the analysed clean moves, so
`npm run profile:rebuild` (no engine calls, tags recomputed from the
stored Stockfish answers) gives the same result twice and definitions can
change later. Per skill: occasions, successes, overall share, share over
the last 50 occasions, and the 5 latest failures as examples (FEN, played
move, better move in Swedish SAN with piece names, like the coach).
Totals: number of clean moves, mean loss, and a Maia rating estimate: for
every clean move the background queue stores Maia's probability for the
played move at every 200 within the engine's 600-2600 interval (11
levels, full distribution per level, smoothing floor for unlisted moves;
a move whose every level fails stays out of the rating),
and the estimate is the level with the highest mean log-likelihood, with
posterior uncertainty and move count; no rating under 20 clean moves
with Maia data. Rebuilds reuse the stored probabilities, never new
engine calls. GET /api/profile returns the profile as JSON.
A profile page (menu button Spelarprofil) renders the payload read-only:
clean move count, the Maia rating with uncertainty and move count (or
"too little data" under 20 moves), and per skill the Swedish name, a
short explanation and the overall and last-50 shares with occasion
counts. The page shows no example boards and no played/better move
captions, keeping the profile compact. Skills with fewer than 10
occasions show as "too little data".
The coach prompt carries a "# Spelarprofil" section built server-side
from the profile: rating and clean move count (or too little data),
the strongest and weakest skills with at least 10 occasions by recent
share in plain text with shares, and — on the player's turn — a note
when the position is an occasion for a weak skill (e.g. a winning
capture exists while "Se materialvinster" is weak), phrased with the
recent miss frequency. Internal skill keys never reach the prompt. The
instructions tell the model to emphasise weaknesses when relevant,
adapt to the profile rating, and claim nothing about the player without
data. The coach cache key changes when the profile changes.

Covered by: tests/player_profile.test.js (one constructed-FEN test per
skill, success and failure: hanging a piece, ignoring vs parrying a
threat, taking vs missing a winning capture, mating vs missing mate in 1,
black-to-move perspective; net rules: even exchange, queen takes defended
pawn, exchange answering a threat, move giving mate; win-chance
precision: missed mate at +9, dropped rook, Black perspective),
tests/win_percent.test.js (Lichess logistic, mate clamp, perspective,
loss floor, class boundaries),
tests/profile_rating.test.js (Maia estimate from constructed
probabilities: argmax, 20-move floor, smoothing, flat-posterior
uncertainty, per-move storage through the background queue, total Maia
failure excluded from the rating),
tests/profile_page.test.ts (rendering: rating, skills, no example
boards or played/better captions, too-little-data states; navigation
from the menu and back, load on open),
tests/coach_profile.test.js (prompt with empty profile, with a weak
material skill plus a winning capture, instruction wording, no internal
keys, cache key changes with the profile),
tests/server_profile.test.js (integration: clean moves stored and
analysed with multipv 1 depth 10 off the critical path, visible layer
and undone move not clean, move after undo not clean while the next can
be, shown hover preview not clean, undo during analysis stays unclean,
aborted games count, malformed flags rejected,
computer moves never recorded, rebuild determinism, memory fallback with
warning and storage field, hover migration idempotent,
GET /api/profile),
tests/thin_client.test.ts (a shown hint marks the move helped via
coachShown, failed/aborted hints keep it clean),
tests/server_game.test.ts (a reference-client move carries the help
flags and coachShown).

## adaptive_opponent

The computer can play as adaptive Maia ("Maia – anpassad efter min
profil") instead of a fixed engine. When a vs-computer game starts, the
server picks the nearest Maia level on the 100-grid (600, 700, …,
2600; ties up) to anchor + result adjustment + challenge, where the
anchor is the profile rating estimate (which keeps its own 200-grid),
the adjustment moves one 100-step on two straight decisive games
(+100 for two wins, −100 for two losses; draws do not count), capped at
±400 from the anchor and reset when the anchor moves a full level, and
the challenge setting adds −100 for Lättare, +0 for Jämn (default), or
+100 for Svårare. The fine grid is used because the Maia3 model answers
differently at 100-steps (measured: distinct top moves and shifting top
probabilities at 600/700/800). With too little profile data (under 20
clean moves) the manual Maia rating is used and the game says so. The
picked level is baked into the game's Maia rating so every engine path
keeps working unchanged, and it stays fixed for the whole game,
including undo and redo.
After an adjustment the streak restarts: the next step needs two NEW
decisive games at the current anchor, counted as decisive games since
the last adjustment in adaptive_state (older states without the count
start a fresh streak).
The game view names the picked level and its reason at game start, e.g.
"Maia 1400 – vald efter din profil (cirka 1400, 64 rena drag)", as a
tiny muted line under the board with almost no margin (hidden when
empty) so the board and coach feedback fit without scrolling on
mobile. A finished adaptive game
(checkmate, stalemate, resignation, or abandonment; games ended before
the first move do not count) records result, level, anchor, adjustment,
challenge, plies, time, reason (resigned/abandoned), and whether the
player used undo in data/adaptive.db — a new file, existing data
untouched. A same-session undo followed by redo records only once. The
"Ge upp" button in adaptive games (enabled once a move is played) asks
"Ge upp partiet? Det räknas som förlust." and resigns through the
server, recorded as a loss with reason "resigned". Starting a new game
(or via the menu) while an adaptive game is on with 4+ own moves asks
"Partiet pågår. Avbryta och räkna det som förlust?" (Ja/Fortsätt
spela) and, on Ja, records the old game as a loss with reason
"abandoned". The abort dialog lives on the setup screen next to the
New game button so it is visible when asked from there (Ja starts the
new game and shows the game view; Fortsätt spela closes the dialog and
goes back to the ongoing game), while the "Ge upp" dialog stays in the
game view. A game with undo is flagged "med ångra": a loss still
counts, but a win or draw with undo moves neither the adjustment nor
the streak and does not break a loss streak (undo wins stay out of the
streak pair). The profile page gains a Motståndare section with the
last games' picked levels and results — e.g. "Maia 1300 – förlust
(uppgivet, med ångra)" — plus how the next level is computed, all in
plain words with no internal keys. The coach feedback names an
adaptive opponent as a plain fact. New games carry a challenge
(default Jämn); unknown challenges and opponents are rejected with 400.
The challenge is saved with the game; old saves default to even. No
engine work is involved in picking the level.

Covered by: tests/adaptive.test.js (nearest level with ties up and
clamping, fallback without an anchor, adjustment steps and caps, reset
on anchor move, streak restart needing two new decisive games,
undo-win handling, reason/undo storage and filtering, summaries and
explanations),
tests/server_adaptive.test.js (fallback level baked in at game start,
level fixed across move and undo, finished mates recorded, abandoned
and pre-move games ignored unless 4+ own moves, resign and abandon
recorded as losses with reasons, two abandons step down, redo-after-undo
recorded once, undo flag on finished games, two-player stays manual,
invalid input rejected),
tests/controller.test.ts (adaptive setup round-trips through saves, old
saves default to an even manual game, picked level note and challenge
sync on boot),
tests/thin_client.test.ts (picked level and reason shown for a new
adaptive game, challenge sent with the move, resign and abandon
confirmations with Ja/Fortsätt spela, no internal keys),
tests/profile_page.test.ts (Motståndare section with levels, results,
reasons, and undo flags; skipped without adaptive data),
tests/opponent.test.ts (maia-adaptive parses as itself, challenge
parsing defaults to even),
tests/coach_feedback.test.js (adaptive opponent named as plain fact),
tests/view.test.ts (give-up button visibility, confirmation dialog,
resigned status text, board track locking, adaptive note styling).

## profile_history

The player profile page shows ability over time as a line graph under the
rating summary ("Förmåga över tid"): the Maia rating estimate as the main
curve with its uncertainty band, always drawn, plus one curve per
checked skill ("Skills i grafen" checkboxes offering the five skills by
their Swedish names, all five checked by default). Each skill has a fixed
color of its own, and the legend repeats every drawn curve in its color.
An unchecked skill is hidden entirely; with every box unchecked only the
rating remains. The checkbox choice is saved in the browser's localStorage
and restored on the next visit. The x-axis is one point per game
(parties in the order played, cumulative over every clean move up to and
including that game); the left axis is rating (600–2600) and the right
axis is skill share (0–100 %). Points reuse the same floors as the
profile itself: no rating under 20 clean moves with Maia data, no skill
share under 10 occasions. Sparse data renders as a gap in the line,
never as zero; an empty history explains itself ("Ingen historik ännu")
instead of drawing axes. History is aggregated server-side from the
already stored clean moves (no new engine calls, deterministic like the
profile itself) and rides along in GET /api/profile; the view renders
only (the stored checkbox choice is view setup, not game logic). Old
payloads without history show no graph.

Covered by: tests/profile_history.test.js (one point per game with
cumulative rating and skill share, gaps for sparse data, history in the
stored profile), tests/profile_page.test.ts (graph with rating legend
and skill checkboxes, per-skill colors matching the legend, hiding
curves, rating-only with an empty selection, empty-history text,
selection persisted between visits), tests/server_profile.test.js
(history flows through the session store to GET /api/profile).

## coverage_report

The test report in git is always current: `npm run test:report` runs the
whole suite once with V8 coverage and rewrites
`.trumpet/test-report.json` with per-file pass/fail, per-source-file
covered/total line counts, the checked-out commit, and whether the tree
was dirty when the run started. A non-blank line counts as coverable
when a V8 range contains its first offset, and as covered when the
innermost such range ran; counts are summed across processes. Only
project scripts are measured: tests, dependencies, bundles, data, and
unreadable files are omitted. A green run marks every test file passed;
a failing run marks only the files named on failure lines and omits the
rest.

Covered by: tests/coverage_report.test.js (merge unit tests: covered,
uncovered and blank lines, count summing across processes, exclusion of
non-source files, omitted unreadable files). The driver itself is
verified by running `npm run test:report` and validating the report
against the AGENTS.md test-report schema.

## opening_names

Known opening positions show their name. The book is the Lichess
opening list (`a.tsv`–`e.tsv`: ECO code, English name, move order),
CC0-licensed, pinned by commit in `tools/openings.pin.json`. The build
(`npm run build`) downloads the files only when they are missing and
generates `data/openings.json` (gitignored); without the download the
build fails clearly instead of shipping nameless. A missing book file
at runtime is graceful: the server answers no name and the view shows
nothing, never an error.

Matching starts from the starting position (both sides normalize
trailing `+`, `#`, `?` and `!` before comparing). A position still on
a book line shows a name: the full SAN order names its own entry and
a mid-line position names its longest named prefix. A transposition
through another move order gets no (or a shorter) name, and once the
move order is no prefix of any book line the position left the book
and nothing shows — no older name lingers. The starting position has
no name. Names stay in English (opening names are not translated);
the shown and prompted form is `ECO · Name`, for example
`C50 · Italian Game`.

The server derives the name from the move history and answers it with
every session response. The game view renders it as its own row under
the turn marker: rendering only, no game logic, visible whenever the
toggle is on and a name is known — even with Tips and feedback off —
and hidden with no name. A toggle `showOpeningName` ("Öppningsnamn" in
Settings, in the Engine advice group) gates both the row and the coach
prompt additions: new games default to on, old saves without the field
default to off, and it is independent of the Tips and feedback toggles.
The same toggle is persisted in view preferences and carried across
new games, undo, and redo like the other view toggles. The
offline-capable reference client has no book data and always shows
nothing there.

The coach prompt gains its own `# Öppning` section: hints carry
`Aktuell:` with the current name (or `ingen`), feedback carries only
`Före draget:` with the name before the player's move (or `ingen`) and
never the current one. Naming the current state is allowed in hint
level 1: it states the position, never a piece, square, or move. The
toggle gates the section: with the toggle off the prompts are
byte-identical to before. The name never dirties a move: it sets no
`coachShown` and is not among the profile move flags. Hint and
feedback caches key the opening state, so on and off never share
entries.

Covered by: tests/openings.test.js (TSV parsing, SAN normalization,
on-line match, leaving the book clears the name, transpositions, start
position, formatting, lazy load without a book file), tests/openings_build.test.js (pin shape,
skip-when-present, clear offline failure, rows from TSV text),
tests/coach_hint.test.js (hint `Aktuell:`
section, toggle off byte-identical, level 1 without squares or moves),
tests/coach_feedback.test.js (`Före draget:` only, never the current
name, toggle off byte-identical),
tests/server_hint.test.js (opening through the session, toggle gating,
cache separation), tests/server_feedback.test.js (before-move name
through the session, toggle gating), tests/view_prefs.test.ts (toggle
persists, missing stays off for old saves),
tests/controller.test.ts (new games default on, old saves off,
carried across new games), tests/view.test.ts (opening row render and
settings grouping), tests/thin_client.test.ts (row shows and hides
with the toggle, never dirties the move, hint and feedback carry the
toggle).

## opening_knowledge

The player learns known openings over time, measured and trained. Every
own move played while the position is still on a book line
(`staysOnBook` in `server/openings.js`) is one occasion carrying both
measures: book fidelity (did the move stay on a book line) and
engine-judged quality (centipawn loss from the mover's perspective, good
within 50 cp). Together they give three states: book move, good
deviation and weak deviation, so the coach praises good deviations
instead of only correcting them.

Occasions aggregate per opening family (the coarse group from the book
name before the colon, e.g. "Sicilian Defense: Najdorf" belongs to
"Sicilian Defense") plus a global total, each split into white, black
and all, and practice (ovning) and real games (parti) are tracked
separately with the same two measures. Every scope reports occasions,
overall book share and a sliding recent share (last 20 at family and
global level, last 10 per line), plus mean engine loss — the same
total-plus-recent shape as the skills, without a new diagram. Weakest
means lowest recent book fidelity on a line with at least 3 attempts;
lines without history never count as weakest. The drill recommends the
weakest line when one qualifies, otherwise the longest main line, which
can always be chosen instead. White and Black are tracked separately.

Practice is its own drill started from the practice menu: pick a family, a color
(white or black), a line (recommended or main line) and whether a
deviation ends the drill or continues with engine feedback. The first
family is selected automatically when the families load, so its
recommended line shows at once and the drill can start directly. The drill
plays the whole book line from the start position with automatic
opponent replies from the same line; the player's moves are assessed
with both measures and feed the practice statistics. Aborting the drill
ends it without recording the unplayed moves as misses. Progress shows
on the profile page with trend per family plus the global total,
separate for practice and games. Coach texts are in Swedish and all game
logic stays on the server; the view only renders.

Covered by: tests/opening_knowledge.test.js (families, fidelity,
classification, aggregation, weakest and main lines),
tests/server_openings.test.js (families and lines endpoints, game and
practice recording through the session, forced book replies, abort,
profile payload), tests/coach_opening.test.js (feedback prompt section),
tests/opening_client.test.ts (settings drill start, family auto-select,
practice note, profile openings section).

## coach_game

A training mode "Spela mot coachen", started from Öva with one
`Starta coachparti` button and no selectors (the model picks color,
focus and moves; the opening goal comes from the book). The coach
reads the player profile and the adaptive rating as its level input.
At game start the model picks the human's color and a learning focus
from level-adapted book lines (shorter lines for beginners); the
picked opening stays a visible goal to play towards from the standard
position, e.g. "Öppningsmål: King's Pawn Game (e4 e5). Din hjälp:
sikta på e4 som nästa öppningsdrag.", shown during the first moves.
The family name always comes from the opening book, never as free
text from the model. The goal follows the book line as the game is
played: it always names the next human move in the line (opponent
replies skipped, e.g. "sikta på Bg2"); once every booked human move
is played it switches to the achieved state (e.g. "g3 spelat,
öppning uppnådd"); when a move leaves the line the line counts as
broken and the goal is hidden. Taking back a move restores the goal
for the restored position. The game notes the picked level, e.g. "Coach –
träningsläge, spelar på din nivå (cirka 1500)."

After the player's move the coach teaches freely after that move and
before its own, as a natural monolog in two steps with freedom in
formulation and pedagogy (no fixed phrase and no fixed closing
question). Step 1 is the coach's own ongoing thought after the
student's move (coach as "jag", player as "du", never third-person talk
about an opponent that has not replied yet); step 2 continues the same
monolog with the coach's reply in first person to the player (Swedish
jag-form, e.g. "Jag spelade ... för att ..., se upp för ..."). Board
hints (pins, hanging pieces, threats and overload) are
the coach's free teaching aids: layers light only when the coach
judges they help the player see what it comments on, otherwise the
list stays empty, and the client keeps the lit layers instead of
wiping them with the view setup. The coach never lights the
whole-board control tints (hints/control): no whole-board coloring
with numbers. Every square the coach names in its text is a clickable
chip in the square's own color from a small palette with readable
contrast; a named move lights its from and to squares in the move's
color; a piece move naming only the to square (Sf3, captures like
Sxf3, mates like Dh7#) lights only that square, sharing the pair's
chip when the same move is also spelled out with both squares (Dh7
next to "dam d3→h7"); piece plus square lights only that square; a
bare piece with no square gets no chip. Clicking a chip marks the
same squares on the board in the same color; one click replaces the
previous marking, and clicking the active chip again clears it. A
move by the player clears the board marking at once while the text
chips stay clickable. The coach waits about two seconds
(`COACH_MOVE_DELAY_MS`, default 2000), then answers with one of the
engines' or the opening book's moves on the player's level and what
the player should watch for. Feedback reads chronologically: first the
comment on the player's move, then the comment on the coach's reply.
Both coach texts use Swedish notation (S for knight, L for bishop, T
for rook, D for queen, K for king; squares like e4 unchanged).
Whenever the position matches a book line, the feedback names the
opening briefly in English inside the Swedish sentence (e.g. "Öppning:
C50 · Italian Game."). The player may take back moves (undo) to try
again for learning. Coach games are separate training games: the
player's moves never feed the profile, the opening statistics or the
adaptive record, so the rating is untouched. Games end by the standard
rules with no separate lesson report. When the model's setup answer
fails the game still starts as a marked coach game with safe defaults
(white, standard position, no focus, no opening goal) instead of
blocking; the coach's later reply stays blocked (503 on the failing
action) until the model answers again.

The player's move comment loads first and the coach's reply loads
second: the feedback area shows a small spinner with the text "Coachen
tänker…" for each step, the first comment stays on screen when the
second loads, and the board is locked for new moves during both loads
until the coach's move is shown.

Covered by: tests/coach_choice.test.js (setup and move prompts with
mission plus freedom and layers only when helpful, first-step mission
without a fixed question or third-person opponent, strict answer
parsing, Swedish free-text notation), tests/thin_client.test.ts
(coach layers survive adoption), tests/coach_game.test.js (LLM-chosen color and
level note, adaptive level baked in, standard position with the book
opening as a goal, reply with both comments and hint
layers, Swedish notation and opening mention, two-step coachComment
without overwriting the first step, training separation from profile
and adaptive record, undo for learning, safe-default start when the
setup answer fails and blocked reply while
the model is down, rejected coach opponent in new games and settings
patches with 410 for stored legacy coach games, real coach with an
injected provider),
tests/hints.test.ts (chronological feedback-before-coach order),
tests/coach_no_smart_hints.test.js (hints/control dropped, never offered),
tests/coach_marks.test.ts (square/move/piece-square/piece-move parsing),
tests/coach_opening_goal.test.js (goal from standard position, level-adapted lines),
tests/coach_view.test.ts (chips, board marking, goal row),
tests/controller.test.ts (player move clears the board marking),
tests/thin_client.test.ts (player move clears the board marking),
tests/requirements.test.js (the documented name resolves).

## coach_opening_variety

The coach varies the opening from game to game instead of offering the
same lines: before the model, the level-filtered book lines narrow to
one varied line, while the goal still resolves against the whole
level-filtered pool and the goal display is unchanged. About 75% of
coach games repeat the weakest practised line (at least 3 attempts on
the line, lowest recent book rate across practice and games, both
colors combined since the human color is picked after); about 25% of
games introduce something new instead (70% an unplayed line in an
already played family, 30% a line from an entirely new family, with
"played" counted from the existing opening history). A missing side
falls over to the other: no weak history picks new, no new lines
repeat weak, and with neither the longest pool line is the default.
The same line never starts two coach games in a row: the previous
game's line is remembered next to the session database (so it
survives restarts) and the next-weakest or another new line is picked
instead; a lone line is kept rather than leaving the coach without a
goal. Variation never breaks game start: a failed pick or a missing
history keeps the whole pool, and an unreadable book keeps the
previous behavior.

Covered by: tests/coach_opening_variety.test.js (weakest repetition,
new fallback and 70/30 weighting, no immediate repeat, single-line
pool, empty pool, narrowed single-candidate setup with no repeat
across restarts), tests/requirements.test.js (the documented name
resolves).

## coach_pause

A visible `Pausa coaching` button in the game view, next to `Tips`,
shown only in coach games: it toggles to `Återuppta coaching` while
paused. Pausing stops only automatic coaching — the comment step and
the talking reply become one silent engine/book move at the player's
level (book line first, then Stockfish, then Maia, then random legal),
with no wait, no model calls, and no new texts. The manual `Tips`
button is a separate call and works as usual while paused. Already
shown advice stays on screen; an in-flight coach answer is aborted
when pausing (the client drops the stale answer and unlocks the
board), and a coach turn caught mid-thought is unblocked by the
silent move. The silent move is logged in the session history like
any reply, and resuming restarts the talking flow from the current
position with nothing to catch up on. The pause is stored per session, so reloading the same game keeps
it, but every new game starts with coaching on and clears it. The pause
is fully separate from the settings feedback toggle (`Återkoppling efter
draget`), which belongs to normal games only: the toggle hides while
a coach game is on screen and never fetches there, while the pause
button hides outside coach games, so each mode shows only its own
control. While a paused silent reply is in flight — including the boot
after a reload with a stored pause — the board stays locked (see
computer_opponent), so the opponent's pieces can never be moved through
the pause window.

Covered by: tests/coach_game.test.js (silent reply with no model
calls, kept advice, rejection outside coach games),
tests/coach_pause.test.ts (button visibility, silent flow and resume,
manual Tips while paused, in-flight abort, reset on new game, hidden
feedback setting, locked board during the paused silent reply and on
boot with a stored pause), tests/requirements.test.js (the documented name
resolves).

## computer_reply_failsafe

A computer reply never hard-locks the game so that a reload is the only
way forward. On the server every direct opponent (classic, Stockfish,
Maia, adaptive Maia and Mixed) falls back to a random legal move when an
engine suggestion fails or is illegal, so a failed engine still answers
with a move while the game is playing. On the client a computer reply
that fails (a rejected action or a lost answer) shows a clear error in
the status row and retries the same reply a few times; retries stop as
soon as the position moves on (undo, redo, a new game or another move).
While retries run the row reads "Datorns drag misslyckades – försöker
igen …"; when every retry fails it reads "Datorns drag misslyckades.
Ångra draget eller starta ett nytt parti." and undo and new game stay
usable. The status-row error is the one exception to mobile_board_layout
(the row otherwise stays empty while the game runs); a successful reply
clears it. A coach-game reply that fails because the model is down stays
blocked (see coach_game) but shows the same error and retries the same
way instead of leaving a dead spinner.

Covered by: tests/server_computer_fallback.test.js (a random legal move
when Stockfish or Maia fail), tests/thin_client.test.ts (the visible
error, the automatic retry landing the reply, undo still working after
exhausted retries).

## coach_speech

A Settings toggle (`Uppläsning av coachen`) reads finished coach texts
aloud through the browser's built-in `SpeechSynthesis`, with `sv-SE`,
`rate 1.0` and `pitch 1.0`, preferring a Swedish voice when one exists
and otherwise falling back to the browser's default voice. The toggle
is off by default, persists in `localStorage` with the other view
settings, and old saves without the flag stay silent. While it is on,
post-move feedback and both Tips levels (1 and 2) are read automatically
as soon as they arrive, as is the coach-game reply; the reply's two
parts are read as two utterances in order: the move comment starts as
soon as it arrives, and the coach's answer follows queued behind it so
it never cuts the comment off (starting at once when the comment
already ended). Only finished
texts are read: the thinking spinner (`Coachen tänker…`) is never read,
and the visible demo marker (`(demo – no AI key)`) is stripped before
reading. Every new text cancels the ongoing reading first, so quick
moves never queue audio; the queued coach-game answer is the only
waiting text, and it is dropped together with the reading when a newer
text interrupts or the voice is stopped; turning the toggle off or
pausing a coach game stops the voice at once. The voice lives in a small synthesis module
called from the controller; the view only renders the toggle and never
holds speech logic. Where speech synthesis is unavailable the game works
unchanged and stays silent.

Covered by: tests/coach_speech.test.ts (voice language/rate/pitch,
cancel before speaking, Swedish voice choice with default fallback,
demo marker stripped, silent by default and without synthesis, toggle
persistence, feedback and hint reading, stop on toggle-off and pause,
coach-game parts read together, thinking text never read),
tests/view_prefs.test.ts (toggle round-trips, old saves stay silent,
non-boolean rejected).

## built_client_bundle

The client bundle (`public/js/main.js`) is a build artifact and is not
stored in Git (it is gitignored). It is built with `npm run build`
(esbuild) and rebuilt automatically when the app starts through the
`predev` and `prestart` hooks, so a fresh clone served with
`npm run dev` serves a current bundle. The test command
(`.trumpet/test-commit`) builds the bundle before running tests, since
Trumpet tests in a fresh worktree with no bundle on disk; this also
covers the browser tests and screenshots, which need the bundle served.
Merged code takes effect only after a rebuild plus a restart of the
host service (see AGENTS.md).

Covered by: tests/build_hooks.test.js (start hooks run the build, the
bundle is gitignored). Fresh-clone serving, the worktree test run, and
empty `git status --short` after `npm run build` are verified manually,
not unit-tested.

## compact_controls

The ingame controls (`#controls`) are one compact row of symbol-only
buttons that never wraps: the buttons shrink on narrow screens and the
row scrolls sideways as a fallback, so the coach texts below keep
their space. Each button shows only its symbol (flip `⇄`, undo `↩`,
redo `↪`, tips `💡`, pause `⏸`, resign `🏳`, drill abort `✕`, menu
`☰`) while `title` and `aria-label` carry the accessible name; dynamic
states (tip level, pause/resume) rename only the accessible name and
keep the symbol. Each button carries `data-icon` naming its slot so the
glyph can later be swapped for custom artwork, and `renderIconButton`
in the view owns the symbol-plus-label update so no call site sets
button text directly. Order, functions, confirmations and visibility
conditions are unchanged.

Covered by: tests/compact_controls.test.ts, tests/requirements.test.js
(the documented name resolves).

## incremental_board_render

Selecting a piece, hovering, or flipping the board must not rebuild
the whole board: `renderBoard` keeps 64 persistent square elements per
container and only rebuilds the children of squares whose piece,
marking, coordinates, or counts changed. Untouched piece images stay
in place, so marking a piece no longer makes every piece flicker.
Click and hover handlers are wired once per square and always call
the latest callbacks, and the move animation still plays once on the
landing square.

Covered by: tests/view.test.ts.
## app_theme

The app renders one shared theme from the card palette (page
`#101A18`, panel `#192320`, button `#252C27`, gold `#E9C382`, primary
text `#F1E5CF`, secondary text `#B8B8A7`, borders `#51594B`, positive
`#BED48B`, active player `#94CF98`, warning `#F0AB60` on `#35271D`,
last-move `#D6AD43`, arrows `#A77CE8`) with `Source Serif 4` for
headings and coach text. All buttons share five states (normal, hover,
pressed, marked, disabled) with at least a 44px touch target; the
marked state merges Selected and Focus with a gold edge, a soft gold
glow and an outer gold ring. Panels, menus, the setup and settings
groups, the engine-hint/coach text (16px, 1.5 line height) and the
credits use the same tokens. Board tiles, pieces, move arrows and
square markings are out of scope for this step and keep their current
rendering.

Covered by: tests/theme.test.ts.

## trumpet_views

The view screenshots for Trumpet's Inspect step show the checked-out commit,
never another app on the machine. With `TRUMPET_VIEWS_DIR` set,
`.trumpet/test-commit` starts the checkout's own server on a free loopback
port under the base path `/views` (so it never starts or proxies Trumpet),
with throwaway session and coach data and without the LLM settings, and
`tools/capture_views.cjs` captures `CH3SS_VIEWS_URL`. Production on port
3000 is never used. Checked by running the test command next to a running
production server: the footer version in the screenshots is the checkout's.
