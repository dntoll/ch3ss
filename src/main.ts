import { startGame } from "./controller.ts";

const container = document.getElementById("board");
if (container === null) {
  throw new Error("Missing #board element");
}
startGame(container, document);
