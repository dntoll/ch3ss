#!/usr/bin/env node
// REQ: trumpet_views - a scripted UCI engine for the Trumpet view server.
// The view screenshots need the coach feedback and hint endpoints, which
// build their facts from engine analysis. This host has the Maia model
// but no native Stockfish binary, so the views server points STOCKFISH_PATH
// here (see .trumpet/test-commit). Answers are canned and deterministic:
// every search reports the same fixed evaluation lines and no best move,
// which is enough for the facts builder (the coach answer itself is the
// flagged fake text while no LLM key is set). Never used by tests or by
// production: both resolve their own engine commands.
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  const parts = buffer.split("\n");
  buffer = parts.pop() ?? "";
  for (const raw of parts) {
    const line = raw.trim();
    if (line === "uci") {
      process.stdout.write("id name scripted-views\nid author trumpet\nuciok\n");
    } else if (line === "isready") {
      process.stdout.write("readyok\n");
    } else if (line.startsWith("go") || line === "stop") {
      process.stdout.write(
        "info depth 10 multipv 1 score cp 20 pv e2e4 e7e5\n" +
          "info depth 10 multipv 2 score cp 10 pv d2d4 d7d5\n" +
          "info depth 10 multipv 3 score cp 0 pv g1f3 g8f6\n" +
          "bestmove (none)\n",
      );
    } else if (line === "quit") {
      process.exit(0);
    }
    // setoption, position and anything else need no answer.
  }
});
