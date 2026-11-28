import { fetchVersion, startGame } from "./controller.js";
const container = document.getElementById("board");
if (container === null) {
    throw new Error("Missing #board element");
}
function getStorage() {
    try {
        return localStorage;
    }
    catch {
        return undefined;
    }
}
// REQ: session_persistence, auto_reload, game_end, turn_display, captured_pieces, new_game, flip_board, computer_opponent
startGame(container, document, {
    statusElement: document.getElementById("status"),
    capturedElement: document.getElementById("captured"),
    newGameElement: document.getElementById("new-game"),
    flipElement: document.getElementById("flip-board"),
    autoFlipElement: document.getElementById("auto-flip"),
    hintsElement: document.getElementById("hints"),
    smartHintsElement: document.getElementById("smart-hints"),
    pinsElement: document.getElementById("pins"),
    hangingElement: document.getElementById("hanging"),
    threatsElement: document.getElementById("threats"),
    overloadElement: document.getElementById("overload"),
    levelElement: document.getElementById("ai-level"),
    modeElement: document.getElementById("game-mode"),
    storage: getStorage(),
    versionElement: document.getElementById("client-version"),
    pollIntervalMs: 5000,
    getVersion: async () => {
        try {
            return await fetchVersion();
        }
        catch (error) {
            console.warn("version poll failed", error);
            throw error;
        }
    },
    onNewVersion: () => {
        console.info("new client version available; reloading");
        location.reload();
    },
});
