// REQ: server_sessions - boot the thin client: open the server session,
// then hand the authoritative position plus its render payload to the
// renderer. The client holds no game logic and no engine workers: every
// evaluation comes from the server.
// REQ: server_analysis - analysis arrives with the session, so the first
// paint already has every hint layer and hover preview.
// REQ: stockfish_engine, maia_engine - hint rows and computer replies are
// computed on the server through the native pool and onnxruntime-node.
import { startClientGame } from "./client_game.ts";
import { createReconnect } from "./reconnect.ts";
import {
  ensureServerSession,
  fetchEngineAnalysis,
  fetchSessionState,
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

// REQ: robustness - any completed HTTP answer means the server is
// reachable; only a network failure counts as down. The banner lives at
// the top level of the page so it shows on the menus and in the game,
// and on reconnect the page reloads from the server-owned position, so
// no game is lost.
const banner = document.getElementById("conn-banner");
const OFFLINE_TEXT =
  "Servern svarar inte. Partiet ligger kvar på servern – försöker ansluta igen…";
const showBanner = (text: string | null): void => {
  if (banner === null) return;
  if (text === null) {
    banner.setAttribute("hidden", "");
    banner.textContent = "";
  } else {
    banner.removeAttribute("hidden");
    banner.textContent = text;
  }
};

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
    // REQ: robustness - the banner shows even before the first answer,
    // so the menus say plainly that the server cannot be reached.
    showOffline();
    showBanner(OFFLINE_TEXT);
    setTimeout(() => void boot(), 5000);
    return;
  }
  showBanner(null);
  const sessionId = session.id;
  const watch = createReconnect({
    probe: async () =>
      (await fetchSessionState(fetch, sessionId).catch(() => null)) !== null,
    onDown: () => showBanner(OFFLINE_TEXT),
    onUp: () => {
      showBanner(null);
      location.reload();
    },
    pollMs: 5000,
  });
  const watchedFetch: typeof fetch = (async (input, init) => {
    try {
      const response = await fetch(input, init);
      watch.noteSuccess();
      return response;
    } catch (error) {
      watch.noteFailure();
      throw error;
    }
  }) as typeof fetch;
  // REQ: session_persistence, auto_reload, game_end, turn_display, captured_pieces, new_game, flip_board, computer_opponent, engine_opponent, engine_hints
  // REQ: server_sessions, server_analysis - every game-changing action
  // goes to the server; the client renders the returned position.
  startClientGame(root, document, {
    sender: async (action: ServerAction) =>
      postSessionAction(watchedFetch, sessionId, action),
    initial: session,
    fetchAnalysis: async (fen: string) => {
      const answer = await fetchEngineAnalysis(watchedFetch, sessionId, { multipv: 1, depth: 12 });
      if (answer === null || answer.fen !== fen) return null;
      return answer;
    },
    // REQ: robustness - tips, feedback and the profile menu share the
    // watched fetch, so their failures raise the offline banner too.
    fetchFn: watchedFetch,
    viewStorage: storage,
    statusElement: document.getElementById("status"),
    // REQ: opening_names - the row under the turn marker and its
    // toggle in the Engine advice group.
    openingElement: document.getElementById("opening"),
    openingToggleElement: document.getElementById("opening-toggle"),
    // REQ: opening_knowledge - the drill status line, picker and abort.
    practiceNoteElement: document.getElementById("practice-note"),
    drillFamilyElement: document.getElementById("drill-family"),
    drillColorElement: document.getElementById("drill-color"),
    drillLineElement: document.getElementById("drill-line"),
    drillModeElement: document.getElementById("drill-mode"),
    drillStartElement: document.getElementById("drill-start"),
    drillStatusElement: document.getElementById("drill-status"),
    drillAbortElement: document.getElementById("drill-abort"),
    coachStartElement: document.getElementById("coach-start"),
    coachStatusElement: document.getElementById("coach-status"),
    capturedElement: document.getElementById("captured"),
    newGameElement: document.getElementById("new-game"),
    flipElement: document.getElementById("flip-board"),
    undoElement: document.getElementById("undo"),
    redoElement: document.getElementById("redo"),
    resignElement: document.getElementById("resign"),
    confirmDialogElement: document.getElementById("confirm-dialog"),
    confirmTextElement: document.getElementById("confirm-text"),
    confirmOkElement: document.getElementById("confirm-ok"),
    confirmCancelElement: document.getElementById("confirm-cancel"),
    tipElement: document.getElementById("tip-button"),
    autoFlipElement: document.getElementById("auto-flip"),
    hintsElement: document.getElementById("hints"),
    previewElement: document.getElementById("preview"),
    smartHintsElement: document.getElementById("smart-hints"),
    pinsElement: document.getElementById("pins"),
    hangingElement: document.getElementById("hanging"),
    threatsElement: document.getElementById("threats"),
    overloadElement: document.getElementById("overload"),
    levelElement: document.getElementById("ai-level"),
    modeElement: document.getElementById("game-mode"),
    engineElement: document.getElementById("engine"),
    ratingElement: document.getElementById("maia-rating"),
    challengeElement: document.getElementById("challenge"),
    adaptiveNoteElement: document.getElementById("adaptive-note"),
    sfHintsElement: document.getElementById("sf-hints"),
    maiaHintsElement: document.getElementById("maia-hints"),
    feedbackHintsElement: document.getElementById("feedback-hints"),
    coachDebugElement: document.getElementById("coach-debug"),
    debugPanelElement: document.getElementById("coach-debug-panel"),
    engineHintsElement: document.getElementById("engine-hints"),
    engineGraphElement: document.getElementById("eval-graph"),
    menuScreenElement: document.getElementById("screen-menu"),
    setupScreenElement: document.getElementById("screen-setup"),
    settingsScreenElement: document.getElementById("screen-settings"),
    practiceScreenElement: document.getElementById("screen-practice"),
    aboutScreenElement: document.getElementById("screen-about"),
    gameScreenElement: document.getElementById("screen-game"),
    profileScreenElement: document.getElementById("screen-profile"),
    setupButtonElement: document.getElementById("goto-setup"),
    continueButtonElement: document.getElementById("goto-game"),
    practiceButtonElement: document.getElementById("goto-practice"),
    settingsButtonElement: document.getElementById("goto-settings"),
    aboutButtonElement: document.getElementById("goto-about"),
    profileButtonElement: document.getElementById("goto-profile"),
    profileElement: document.getElementById("profile"),
    backToMenuElements: [
      document.getElementById("game-menu"),
      document.getElementById("setup-menu"),
      document.getElementById("settings-menu"),
      document.getElementById("practice-menu"),
      document.getElementById("about-menu"),
      document.getElementById("profile-menu"),
    ].filter((el): el is HTMLElement => el !== null),
    versionElement: document.getElementById("client-version"),
    pollIntervalMs: 5000,
    getVersion: async () => {
      try {
        return await fetchVersion("/version", watchedFetch);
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
