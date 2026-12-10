# Third-party licenses

Our own code is MIT-licensed (see `LICENSE`). The chess engines and
runtimes below keep their own licenses. Nothing below is re-licensed;
when an engine binary or weight file is bundled with the app, its full
license text ships next to the file.

## Stockfish — GPL-3.0-only

- What: chess engine used as opponent and analysis, run natively on the
  server via UCI (Fas 3).
- Upstream engine: <https://github.com/official-stockfish/Stockfish>
- Native binary: official `sf_17` release (`stockfish-ubuntu-x86-64-avx2`),
  resolved at runtime from `STOCKFISH_PATH` or `vendor-native/stockfish`
  (gitignored, ~79 MB); never shipped in git and never sent to the
  browser. The retired browser bundle (`public/stockfish/`, nmrugg
  single-threaded lite + `COPYING.txt`) stays on disk for the
  offline-capable reference client but is no longer served.
- License: GNU General Public License v3.0 (`GPL-3.0-only`); full text in
  `public/stockfish/COPYING.txt` (from upstream `Copying.txt`).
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

- What: smallest Maia-3 checkpoint, run on the server via
  onnxruntime-node (Fas 3). Read from disk as `public/maia/maia3-5m.onnx`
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

## onnxruntime-node — MIT

- What: runs the Maia-3 model on the server (Fas 3).
- Source: <https://github.com/microsoft/onnxruntime>
  (npm package `onnxruntime-node@1.31.1`, pinned caret).
- The npm tarball ships prebuilt natives (incl. linux/x64); its
  postinstall downloader is not needed and may fail behind a proxy —
  `require("onnxruntime-node")` works without it. The browser
  `onnxruntime-web` package remains a dev/test dependency only.
- License: MIT (npm registry license field, Microsoft).

## js-chess-engine — MIT (current opponent)

- What: the in-app computer opponent today (levels 1–5), kept as an
  alternative alongside Stockfish and Maia.
- Source: <https://github.com/josefjadrny/js-chess-engine> (npm package
  `js-chess-engine@2.4.6`).
- License: MIT (npm registry license field and bundled `LICENSE` file).

## Chess openings (Lichess) — CC0-1.0

- What: opening names (ECO code, English name, move order) shown in the
  game view and the coach prompt (see `opening_names` in `requirements.md`).
- Source: <https://github.com/lichess-org/chess-openings>, pinned by
  commit in `tools/openings.pin.json` (files `a.tsv`–`e.tsv`).
- License: CC0 1.0 Universal (public domain dedication, see the
  repository's `LICENSE` file). No attribution is legally required; this
  entry records the source anyway.
- Consequence: the build downloads the pinned files and generates
  `data/openings.json` (gitignored, never shipped in git). Names stay in
  English since opening names are not translated.

## Compatibility verdict (Fas 0)

- No non-commercial restriction found on any weight or code we plan to
  use — nothing forbids this integration, so work continues.
- GPL (Stockfish) and AGPL (Maia-3) are copyleft: the combined
  distribution must offer the corresponding engine sources, and AGPL §13
  applies when the app is served over the network. Our own MIT code stays
  MIT; the engine artifacts stay under their licenses.
