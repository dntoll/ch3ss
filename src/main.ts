// REQ: server_sessions - boot the thin client: open the server session,
// then hand the authoritative position plus its render payload to the
// renderer. The client holds no game logic; it only renders.
// REQ: server_analysis - analysis arrives with the session, so the first
// paint already has every hint layer and hover preview.
import { startClientGame } from "./client_game.ts";
import type { ElementLike } from "./view.ts";
import type { OpponentKind, StorageLike } from "./controller.ts";
import { PortEngine, wrapBrowserWorker } from "./engines/runner.ts";
import { StockfishEngine, wrapUciWorker } from "./engines/stockfish_engine.ts";
import type { Engine } from "./engines/types.ts";
import {
  ensureServerSession,
  fetchVersion,
  postSessionAction,
} from "./session_client.ts";
import type { ServerAction, ServerSession } from "./session_client.ts";

const boardElement = document.getElementById("board");
if (boardElement === null) {
  throw new Error("Missing #board element");
}
const container: ElementLike = boardElement;

function getStorage(): StorageLike | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

const engines = new Map<OpponentKind, Engine>();

// REQ: engine_opponent - worker engines are created once and reused; the
// classic engine needs no worker: it answers on the server.
function createEngine(kind: OpponentKind): Engine | null {
  if (kind === "classic") return null;
  const cached = engines.get(kind);
  if (cached !== undefined) return cached;
  const engine: Engine =
    kind === "stockfish"
      ? new StockfishEngine(
          wrapUciWorker(new Worker("/stockfish/stockfish-19-lite-single.js")),
        )
      : new PortEngine(
          // Module worker: onnxruntime-web loads its WASM glue with a
          // dynamic import(), which classic workers cannot run.
          wrapBrowserWorker(new Worker("/js/workers/maia-engine.js", { type: "module" })),
          "maia",
        );
  engines.set(kind, engine);
  return engine;
}

function stopEngines(): void {
  for (const engine of engines.values()) {
    try {
      engine.stop();
    } catch {
      // A stopped engine stays usable; ignore teardown noise.
    }
  }
}

function showOffline(): void {
  container.textContent = "";
  const notice = document.createElement("p");
  notice.id = "server-offline";
  notice.textContent =
    "Servern svarar inte. Partiet ligger kvar på servern — försöker ansluta igen…";
  container.appendChild(notice);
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
  startClientGame(container, document, {
    sender: async (action: ServerAction) =>
      postSessionAction(fetch, sessionId, action),
    initial: session,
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
    createEngine,
    stopEngines,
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
