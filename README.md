# ch3ss

A small open-source chess app (TypeScript, MVC) that runs in the browser.
The long-term goal is a chess-teacher app: Stockfish judges whether a move
is good, Maia predicts what a human at your level would play, and both can
be played against.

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
