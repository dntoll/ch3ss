// REQ: server_sessions - boot the thin client: open the server session,
// then hand the authoritative position plus its render payload to the
// renderer. The client holds no game logic and no engine workers: every
// evaluation comes from the server.
// REQ: server_analysis - analysis arrives with the session, so the first
// paint already has every hint layer and hover preview.
// REQ: stockfish_engine, maia_engine - hint rows and computer replies are
// computed on the server through the native pool and onnxruntime-node.
import { startClientGame } from "./client_game.ts";
import {
  ensureServerSession,
  fetchEngineAnalysis,
  fetchVersion,
  postSessionAction,
} from "./session_client.ts";
import type { ServerAction, ServerSession } from "./session_client.ts";
import type { StorageLike } from "./controller.ts";
import type { ElementLike } from "./view.ts";

const container = document.getElementById("board");
if (container === null) {
  throw new Error("Missing #board element");
}
const root: ElementLike = container;

function getStorage(): StorageLike | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

function showOffline(): void {
  root.textContent = "";
  const notice = document.createElement("p");
  notice.id = "server-offline";
  notice.textContent =
    "Servern svarar inte. Partiet ligger kvar på servern — försöker ansluta igen…";
  root.appendChild(notice);
}

async function boot(): Promise<void> {
  const storage = getStorage();
  let session: ServerSession | null = null;
  try {
    session = storage ? await ensureServerSession(fetch, storage) : null;
  } catch {
    session = null;
  }
  if (session === null || session.analysis == null) {
    // REQ: server_sessions - without a server answer there is no game to
    // render (the server owns every position); retry until it answers.
    // Visible reconnect handling arrives with robustness (phase 5).
    showOffline();
    setTimeout(() => void boot(), 5000);
    return;
  }
  const sessionId = session.id;
  // REQ: session_persistence, auto_reload, game_end, turn_display, captured_pieces, new_game, flip_board, computer_opponent, engine_opponent, engine_hints
  // REQ: server_sessions, server_analysis - every game-changing action
  // goes to the server; the client renders the returned position.
  startClientGame(root, document, {
    sender: async (action: ServerAction) =>
      postSessionAction(fetch, sessionId, action),
    initial: session,
    fetchAnalysis: async (fen: string) => {
      const answer = await fetchEngineAnalysis(fetch, sessionId, { multipv: 1, depth: 12 });
      if (answer === null || answer.fen !== fen) return null;
      return answer;
    },
    viewStorage: storage,
    statusElement: document.getElementById("status"),
    capturedElement: document.getElementById("captured"),
    newGameElement: document.getElementById("new-game"),
    flipElement: document.getElementById("flip-board"),
    undoElement: document.getElementById("undo"),
    redoElement: document.getElementById("redo"),
    autoFlipElement: document.getElementById("auto-flip"),
    hintsElement: document.getElementById("hints"),
    smartHintsElement: document.getElementById("smart-hints"),
    pinsElement: document.getElementById("pins"),
    hangingElement: document.getElementById("hanging"),
    threatsElement: document.getElementById("threats"),
    overloadElement: document.getElementById("overload"),
    levelElement: document.getElementById("ai-level"),
    modeElement: document.getElementById("game-mode"),
    engineElement: document.getElementById("engine"),
    ratingElement: document.getElementById("maia-rating"),
    sfHintsElement: document.getElementById("sf-hints"),
    maiaHintsElement: document.getElementById("maia-hints"),
    coachHintsElement: document.getElementById("coach-hints"),
    coachDebugElement: document.getElementById("coach-debug"),
    debugPanelElement: document.getElementById("coach-debug-panel"),
    engineHintsElement: document.getElementById("engine-hints"),
    engineGraphElement: document.getElementById("eval-graph"),
    menuScreenElement: document.getElementById("screen-menu"),
    setupScreenElement: document.getElementById("screen-setup"),
    settingsScreenElement: document.getElementById("screen-settings"),
    aboutScreenElement: document.getElementById("screen-about"),
    gameScreenElement: document.getElementById("screen-game"),
    setupButtonElement: document.getElementById("goto-setup"),
    continueButtonElement: document.getElementById("goto-game"),
    settingsButtonElement: document.getElementById("goto-settings"),
    aboutButtonElement: document.getElementById("goto-about"),
    backToMenuElements: [
      document.getElementById("game-menu"),
      document.getElementById("setup-menu"),
      document.getElementById("settings-menu"),
      document.getElementById("about-menu"),
    ].filter((el): el is HTMLElement => el !== null),
    versionElement: document.getElementById("client-version"),
    pollIntervalMs: 5000,
    getVersion: async () => {
      try {
        return await fetchVersion();
      } catch (error) {
        console.warn("version poll failed", error);
        throw error;
      }
    },
    onNewVersion: () => {
      console.info("new client version available; reloading");
      location.reload();
    },
  });
}

void boot();
