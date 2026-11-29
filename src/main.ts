import { fetchVersion, startGame } from "./controller.ts";
import type { GameState, OpponentKind, StorageLike } from "./controller.ts";
import type { ServerAction } from "./session_client.ts";
import { ensureServerSession, postSessionAction } from "./session_client.ts";
import { PortEngine, wrapBrowserWorker } from "./engines/runner.ts";
import { StockfishEngine, wrapUciWorker } from "./engines/stockfish_engine.ts";
import type { Engine } from "./engines/types.ts";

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

const engines = new Map<OpponentKind, Engine>();

// REQ: engine_opponent - worker engines are created once and reused; the
// classic engine needs no worker.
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

// REQ: server_sessions - boot the server session before the board: reuse
// the stored id while the server knows it, else create and store a fresh
// one. Without a server answer the game boots from the local cache and
// every action runs locally.
const bootStorage = getStorage();
let bootSessionId: string | null = null;
let bootState: GameState | null = null;
if (bootStorage) {
  try {
    const boot = await ensureServerSession(fetch, bootStorage);
    if (boot !== null) {
      bootSessionId = boot.id;
      bootState = boot.state;
    }
  } catch {
    bootSessionId = null;
  }
}
const serverSend =
  bootStorage === undefined || bootSessionId === null
    ? undefined
    : async (action: ServerAction): Promise<GameState | null> => {
        const answer = await postSessionAction(fetch, bootSessionId as string, action);
        return answer?.state ?? null;
      };

// REQ: session_persistence, auto_reload, game_end, turn_display, captured_pieces, new_game, flip_board, computer_opponent, engine_opponent, engine_hints
// REQ: server_sessions - every game-changing action goes to the server.
startGame(container, document, {
  serverSend,
  initialState: bootState,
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
  storage: getStorage(),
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
