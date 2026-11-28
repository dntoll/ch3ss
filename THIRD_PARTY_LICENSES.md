# Third-party licenses

Our own code is MIT-licensed (see `LICENSE`). The chess engines and
runtimes below keep their own licenses. Nothing below is re-licensed;
when an engine binary or weight file is bundled with the app, its full
license text ships next to the file.

## Stockfish — GPL-3.0-only

- What: chess engine used as opponent and analysis safety net (Fas 2).
- Upstream engine: <https://github.com/official-stockfish/Stockfish>
- Bundled build: nmrugg/stockfish.js release v19.0.1, single-threaded lite:
  `public/stockfish/stockfish-19-lite-single.js` (28 230 B glue,
  "Stockfish.js 19", GPLv3 header, Chess.com LLC) +
  `public/stockfish/stockfish-19-lite-single.wasm` (1 845 971 B, embedded
  net nn-61e7af4bb97d by Chris Bao). Total download ~1,87 MB, no COOP/COEP
  headers needed (no SharedArrayBuffer). Served as `application/wasm`.
- License: GNU General Public License v3.0 (`GPL-3.0-only`); full text in
  `public/stockfish/COPYING.txt` (from upstream `Copying.txt`) and served
  at `/stockfish/COPYING.txt`.
- Consequence: distributing the app with the Stockfish binary is
  distribution of GPL software — offer the corresponding source.

## Maia-3 code — AGPL-3.0-only

- What: human-like move-prediction model code (Fas 3). We follow the
  official implementation, not third-party re-exports.
- Source: <https://github.com/CSSLab/maia3>
- License: GNU Affero General Public License v3.0 (`AGPL-3.0-only`),
  confirmed via the repository's GitHub license field; the model cards
  (e.g. `UofTCSSLab/Maia3-79M`) name AGPLv3 for the weights as well.

## Maia-3 weights (5M) — AGPL-3.0-only

- What: smallest Maia-3 checkpoint, run in the browser via
  onnxruntime-web (Fas 3). Shipped as `public/maia/maia3-5m.onnx`
  (21 348 949 B, opset 17), exported by us from the official PyTorch
  checkpoint with the official `CSSLab/maia3` code (no third-party
  re-export); RMSNorm expressed with mathematically identical primitive
  ops for opset-17 compatibility (verified: 1.7e-5 max abs diff vs
  torch). The export script is not shipped; rerun from the release
  checkpoint when the model changes.
- Sources: <https://github.com/CSSLab/maia3> and
  <https://huggingface.co/UofTCSSLab/Maia3-5M>
  (also mirrored as `MaiaChess/maia3`). Official vocabulary cross-checked
  against `maia-platform-frontend/src/lib/engine/data/all_moves_maia3.json`.
- License: `AGPL-3.0-only`. The model card points to the repo for the
  code/weights license ("see repo for code/weights license"); the `maia3`
  repository is AGPL-3.0 and its model cards (e.g. `UofTCSSLab/Maia3-79M`)
  name AGPLv3 for the weights. The weights are open (no non-commercial
  restriction found).
- Consequence: AGPL §13 covers network use — serving the app with the
  model requires offering the corresponding source. Keep the model file
  unmodified and clearly attributed.

## maia-platform-frontend — GPL-3.0-only (reference only)

- What: official reference for running Maia in the browser.
  Used as documentation, not bundled.
- Source: <https://github.com/CSSLab/maia-platform-frontend>
- License: GNU General Public License v3.0 (`GPL-3.0-only`), confirmed via
  the repository's GitHub license field.

## onnxruntime-web — MIT

- What: runs the Maia-3 model in the browser (Fas 3).
- Source: <https://github.com/microsoft/onnxruntime>
  (npm package `onnxruntime-web@1.31.1`, pinned exact).
- Served runtime: `public/maia/ort/ort-wasm-simd-threaded.{mjs,wasm}`
  (14 848 852 B wasm) copied from the npm package at build time.
  Only threaded WASM builds ship upstream, so the app serves
  COOP/COEP headers and runs inference single-threaded to limit memory
  (iPhone caveat documented in the Fas 3 report: a 4 GB SAB reservation
  can fail while a previous page is still held).
- License: MIT (npm registry license field, Microsoft).

## js-chess-engine — MIT (current opponent)

- What: the in-app computer opponent today (levels 1–5), kept as an
  alternative alongside Stockfish and Maia.
- Source: <https://github.com/josefjadrny/js-chess-engine> (npm package
  `js-chess-engine@2.4.6`).
- License: MIT (npm registry license field and bundled `LICENSE` file).

## Compatibility verdict (Fas 0)

- No non-commercial restriction found on any weight or code we plan to
  use — nothing forbids this integration, so work continues.
- GPL (Stockfish) and AGPL (Maia-3) are copyleft: the combined
  distribution must offer the corresponding engine sources, and AGPL §13
  applies when the app is served over the network. Our own MIT code stays
  MIT; the engine artifacts stay under their licenses.
