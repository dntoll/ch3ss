import { fetchVersion, startGame } from "./controller.ts";
import type { StorageLike } from "./controller.ts";

const container = document.getElementById("board");
if (container === null) {
  throw new Error("Missing #board element");
}

function getStorage(): StorageLike | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

// REQ: session_persistence, auto_reload, game_end, turn_display, captured_pieces, new_game, flip_board
startGame(container, document, {
  statusElement: document.getElementById("status"),
  capturedElement: document.getElementById("captured"),
  newGameElement: document.getElementById("new-game"),
  flipElement: document.getElementById("flip-board"),
  autoFlipElement: document.getElementById("auto-flip"),
  storage: getStorage(),
  pollIntervalMs: 5000,
  getVersion: () => fetchVersion(),
  onNewVersion: () => location.reload(),
});
