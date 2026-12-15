# ch3ss

A small open-source chess app (TypeScript, MVC) that runs in the browser.
The long-term goal is a chess-teacher app: Stockfish judges whether a move
is good, Maia predicts what a human at your level would play, and both can
be played against.

![The board at the starting position](docs/screenshots/board.png)

## Play

- Two players on one board, or play as White or Black against the computer.
- Opponents: the classic built-in engine, Stockfish, or human-like Maia.
- Full rules: castling, en passant, promotion, check, checkmate, stalemate,
  undo/redo, and saved games that survive a reload.

## Opening book

Known opening positions show their name and ECO code under the board,
for example `C20 · King's Pawn Game`:

![The opening name after 1. e4 e5](docs/screenshots/opening-book.png)

The built-in practice drill (menu: Öva) trains whole opening lines from
the book — family, color, and line of your choice — and the player
profile tracks your opening knowledge per family over time.

## Adapted to you

- **Opponent level:** AI difficulty 1–5, a Maia rating from 600 to 2600,
  or adaptive Maia, which follows your measured rating up and down.
- **Coach tips:** post-move feedback in plain words, a two-level Tips
  button (theme first, concrete follow-up on request), and a full
  "play the coach" training mode.
- **Board choice:** flip the board to either side, auto-turn to the side
  to move, toggleable coordinates, control hints, and pin/hanging/
  threat/overload layers.

The analysis view marks who controls each square and how many attackers
each side has there:

![Control hints and attacker counts after 1. e4 e5](docs/screenshots/coach.png)

## Run

```sh
npm install
npm run build
npm run dev
```

The app is served on port 3000. `npm test` runs the full suite.

## Architecture

- Model: chess state and rules (`src/model.ts`).
- View: rendering only, no game logic (`src/view.ts`).
- Controller: user input and game flow (`src/controller.ts`).
- Analysis: pure chess-fact computation as JSON (`src/analysis/`).
  Validated against independent oracles, see `validation/REPORT.md`.
  Do not change it in the engine-integration work.

## Engines

The current in-app opponent is
[js-chess-engine](https://github.com/josefjadrny/js-chess-engine) (MIT,
levels 1–5); it stays as an alternative.

Planned additions (licenses recorded in `THIRD_PARTY_LICENSES.md`):

- [Stockfish](https://github.com/official-stockfish/Stockfish) (GPL-3.0):
  opponent levels and the analysis safety net.
- [Maia-3](https://github.com/CSSLab/maia3) (AGPL-3.0, code and weights):
  human-like opponent and move probabilities at your rating level.
- Browser reference:
  [maia-platform-frontend](https://github.com/CSSLab/maia-platform-frontend)
  (GPL-3.0), run via `onnxruntime-node` (MIT).

## License

Our own code is MIT-licensed, see `LICENSE`. Bundled engines keep their
own licenses, see `THIRD_PARTY_LICENSES.md` and the in-app About section.
