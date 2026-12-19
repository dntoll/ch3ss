// REQ: server_analysis - the thin client. It owns no game logic: every
// position-changing action is posted to the server and the complete answer
// (position plus render payload) is adopted and drawn. Analysis displays
// (control, pins, hanging pieces, threats, overloads, hover previews) and
// legal targets all come from the payload, so hovering and selecting need
// no network calls and no analysis or motor code ships in this bundle.
import { APP_BASE } from "./app_base.ts";
import { algebraic, parseSquare } from "./analysis/squares.ts";
import type { Color, Position } from "./model.ts";
import { findKing } from "./model.ts";
import type { GameState, StartGameOptions } from "./controller.ts";
import { feedbackTarget, fetchOpeningFamilies, fetchOpeningFamilyDetail, fetchProfilePayload, profileViewOf } from "./session_client.ts";
import type { ProfilePayload } from "./session_client.ts";
import {
  evalGraphPoints,
  loadEvalJournal,
  markEnginesUnavailable,
  mergeHintAnalysis,
  placeholderHints,
  recordEval,
  saveEvalJournal,
  stateWithJournalEvals,
} from "./engine_client.ts";
import { coachRowText, fetchSessionFeedback, fetchSessionHint } from "./coach.ts";
import { browserCoachSpeaker } from "./speech.ts";
import type { CoachSpeaker } from "./speech.ts";
import { parseChallenge, parseEngineLevel, parseMaiaRating, parseOpponentKind } from "./option_parsers.ts";
import type { PositionPayload } from "./position_payload.ts";
import { watchForUpdates } from "./session_client.ts";
import type { ServerAction, ServerEngineAnalysis, ServerSession } from "./session_client.ts";
import { loadViewPrefs, saveViewPrefs, viewPrefsOf } from "./view_prefs.ts";
import type { ViewPrefs } from "./view_prefs.ts";
import {
  frameOpponentLabel,
  frameTurnText,
  renderAdaptiveNote,
  renderBoard,
  renderCaptured,
  renderCoachGoal,
  renderConfirm,
  renderEngineHints,
  renderEvalGraph,
  renderFrameTop,
  renderIconButton,
  renderOpeningName,
  renderPracticeNote,
  renderProfile,
  renderResignButton,
  renderStatus,
  renderVersion,
  statusText,
} from "./view.ts";
import type {
  BoardArrow,
  CoachBoardMark,
  CoachMarkClick,
  ConfirmDialog,
  DocumentLike,
  ElementLike,
} from "./view.ts";
import { nextCoachMarkId } from "./coach_marks.ts";

export type ThinSender = (action: ServerAction) => Promise<ServerSession | null>;

export type ThinClientOptions = Omit<
  StartGameOptions,
  "storage" | "serverSend" | "initialState" | "createEngine" | "stopEngines"
> & {
  // REQ: opening_names - the row under the turn marker and its
  // Settings toggle in the Engine advice group.
  readonly openingElement?: ElementLike | null;
  readonly openingToggleElement?: ElementLike | null;
  // REQ: opening_knowledge - the drill status line in the game and the
  // drill picker in the practice menu. The client only renders what the
  // server answers and posts the picked drill spec with a new game.
  readonly practiceNoteElement?: ElementLike | null;
  readonly drillFamilyElement?: ElementLike | null;
  readonly drillColorElement?: ElementLike | null;
  readonly drillLineElement?: ElementLike | null;
  readonly drillModeElement?: ElementLike | null;
  readonly drillStartElement?: ElementLike | null;
  readonly drillStatusElement?: ElementLike | null;
  readonly drillAbortElement?: ElementLike | null;
  // REQ: coach_game - the Öva training game starts with one button; the
  // model picks color, opening and moves, so there are no selectors.
  readonly coachStartElement?: ElementLike | null;
  readonly coachStatusElement?: ElementLike | null;
  // REQ: coach_pause - the pause button in the game view, next to Tips.
  // Only coach games show it; the settings feedback row only shows in
  // other games, so each mode shows only its own control.
  readonly coachPauseElement?: ElementLike | null;
  readonly feedbackRowElement?: ElementLike | null;
  // REQ: coach_speech - the read-aloud toggle in Settings plus an
  // injectable voice so tests can listen without audio.
  readonly speechToggleElement?: ElementLike | null;
  readonly speaker?: CoachSpeaker | null;
  readonly sender: ThinSender;
  readonly initial: ServerSession;
  readonly viewStorage?: StartGameOptions["storage"];
  // REQ: stockfish_engine, maia_engine - engine analysis comes from the
  // server; the client only renders the merged rows.
  readonly fetchAnalysis: (fen: string) => Promise<ServerEngineAnalysis | null>;
  // REQ: coach_feedback - debug view (toggle plus prompt/answer panel).
  readonly coachDebugElement?: ElementLike | null;
  readonly debugPanelElement?: ElementLike | null;
  // REQ: robustness - every server call (profile on the menus; tips and
  // feedback in the game) goes through this fetch so the production
  // client can wire it to the reconnect watch and the offline banner
  // shows wherever the user is. Defaults to the global fetch.
  readonly fetchFn?: typeof fetch;
};

// REQ: menu_screens - one visible screen at a time; every screen except
// the main menu can go back to it. The practice screen groups one section
// per exercise type, starting with the opening drill, so more exercises
// can be added without changing the menu structure.
export type ScreenName = "menu" | "setup" | "settings" | "practice" | "about" | "game" | "profile";

// REQ: server_analysis - the thin game client: server-owned positions,
// payload-driven rendering, local selection and view state only.
export function startClientGame(
  container: ElementLike,
  doc: DocumentLike,
  options: ThinClientOptions,
): () => void {
  if (options.initial.analysis == null) {
    throw new Error("thin client needs a server analysis payload to render");
  }
  const storedPrefs = options.viewStorage ? loadViewPrefs(options.viewStorage) : null;
  let game: GameState = {
    ...options.initial.state,
    ...(storedPrefs ?? {}),
    // REQ: opening_names - new games default to on; sessions saved
    // before the toggle existed have no flag and stay off.
    showOpeningName:
      storedPrefs?.showOpeningName ?? options.initial.state.showOpeningName ?? false,
  };
  // REQ: coach_game - a stored coach reply keeps the layers the coach
  // lit: the saved view setup must not wipe them on boot.
  {
    const boot = options.initial.state as GameState & {
      coachGame?: unknown;
      coachLayers?: unknown;
      hints?: boolean;
      showPins?: boolean;
      showHanging?: boolean;
      showThreats?: boolean;
      showOverload?: boolean;
    };
    if (boot.coachGame === true && boot.coachLayers !== null && boot.coachLayers !== undefined) {
      game = {
        ...game,
        hints: boot.hints ?? game.hints,
        showPins: boot.showPins ?? game.showPins,
        showHanging: boot.showHanging ?? game.showHanging,
        showThreats: boot.showThreats ?? game.showThreats,
        showOverload: boot.showOverload ?? game.showOverload,
      };
    }
  }
  let analysis: PositionPayload = options.initial.analysis;
  // REQ: opening_names - the name for the adopted position, answered by
  // the server alongside the state. The reference client has no book and
  // keeps this null, so its row always stays empty.
  let opening: string | null = options.initial.opening ?? null;
  let selected: Position | null = null;
  let hoverKey: string | null = null;
  const viewStorage = options.viewStorage ?? null;
  // REQ: eval_graph - the sparkline journals fen->score itself because the
  // server clears per-position hint data on every action.
  const evalJournal = loadEvalJournal(viewStorage);

  const netFetch: typeof fetch = options.fetchFn ?? fetch;
  const persistPrefs = (): void => {
    if (viewStorage) saveViewPrefs(viewStorage, viewPrefsOf(game));
  };
  // REQ: coach_speech - finished coach texts are read aloud while the
  // setting is on. Each new text interrupts the ongoing reading, except
  // the coach-game reply, which waits behind the move comment instead.
  const speaker = options.speaker ?? browserCoachSpeaker();
  const speakCoachTexts = (...texts: readonly (string | null)[]): void => {
    if (!game.coachSpeech) return;
    const combined = texts
      .filter((text): text is string => text !== null && text.trim() !== "")
      .join(" ");
    speaker.speak(combined);
  };
  const queueCoachText = (text: string | null): void => {
    if (!game.coachSpeech) return;
    speaker.speakAfter(text);
  };

  // REQ: coach_hint - the Tips button: enabled on the player's turn.
  // The label follows the shown hint level (Tips, then Mer tips, then
  // Tips visat and disabled). A shown hint marks the move as helped; a
  // requested-but-never-shown hint (failure, abort, or a position change
  // mid-flight) sets nothing and stays clean.
  let tipFlight: string | null = null;
  const tipFen = (): string => analysis.fen;
  const tipShownLevel = (): number =>
    game.coachAdvice !== null && game.coachFen === tipFen() ? game.tipLevel : 0;
  const syncTipButton = (): void => {
    const button = options?.tipElement;
    if (button === null || button === undefined) return;
    const shown = tipShownLevel();
    const playable =
      game.status === "playing" &&
      (game.mode === "two-player" || game.turn === game.humanColor);
    // REQ: compact_controls - the tip button keeps its symbol; the level
    // goes to the accessible name so the row stays one line.
    renderIconButton(button, "💡", shown >= 2 ? "Tips visat" : shown === 1 ? "Mer tips" : "Tips");
    button.disabled = !(playable && shown < 2);
  };

  // REQ: coach_pause - the pause button near Tips, shown only in coach
  // games so each mode shows only its own control. It stays clickable
  // while the coach thinks, so the wait can be aborted mid-thought;
  // manual Tips is untouched and always works.
  const syncPauseButton = (): void => {
    const button = options?.coachPauseElement;
    if (button !== null && button !== undefined) {
      const coach = isCoachGame();
      button.style?.setProperty("display", coach ? "" : "none");
      // REQ: compact_controls - the pause button keeps its symbol; the
      // state goes to the accessible name so the row stays one line.
      renderIconButton(button, "⏸", coachPaused ? "Återuppta coaching" : "Pausa coaching");
      button.disabled = !coach || game.status !== "playing";
    }
    // REQ: coach_pause - the settings feedback row belongs to normal
    // games only: it hides while a coach game is on screen.
    if (options?.feedbackRowElement !== null && options?.feedbackRowElement !== undefined) {
      options.feedbackRowElement.style?.setProperty("display", isCoachGame() ? "none" : "");
    }
  };

  // REQ: server_analysis - adopt a server-validated answer: the
  // authoritative game plus the client's own view setup and selection.
  // REQ: coach_game - a coach reply keeps the layers the coach lit: the
  // client's view setup must not wipe the automatic hints.
  const adoptAnswer = (answer: ServerSession | null): boolean => {
    if (answer === null || answer.analysis == null) {
      console.warn("server action failed; keeping the last known position");
      return false;
    }
    const prefs = viewPrefsOf(game);
    const incoming = answer.state as GameState & {
      coachGame?: unknown;
      coachLayers?: unknown;
      hints?: boolean;
      showPins?: boolean;
      showHanging?: boolean;
      showThreats?: boolean;
      showOverload?: boolean;
    };
    game =
      incoming.coachGame === true &&
      incoming.coachLayers !== null &&
      incoming.coachLayers !== undefined
        ? {
            ...answer.state,
            ...prefs,
            hints: incoming.hints ?? prefs.hints,
            showPins: incoming.showPins ?? prefs.showPins,
            showHanging: incoming.showHanging ?? prefs.showHanging,
            showThreats: incoming.showThreats ?? prefs.showThreats,
            showOverload: incoming.showOverload ?? prefs.showOverload,
          }
        : { ...answer.state, ...prefs };
    analysis = answer.analysis;
    opening = answer.opening ?? null;
    selected = null;
    hoverKey = null;
    return true;
  };

  const sender = options.sender;

  // REQ: adaptive_opponent - the player's own plies so far, counted the
  // same way the server counts them for the abandon rule.
  const humanPlies = (): number =>
    game.past.filter((snapshot) => snapshot.turn === game.humanColor).length;

  // REQ: adaptive_opponent - the give-up/abandon confirmations. Each
  // dialog only labels the choice (Ja/Fortsätt spela); the pending action
  // runs when Ja is pressed and is dropped on Fortsätt spela. The
  // new-game abort lives on the setup screen, the give-up one in the
  // game view, so each is visible where it is asked.
  type ConfirmScreen = "setup" | "game";
  let pendingConfirm: {
    readonly dialog: ConfirmDialog;
    readonly run: () => void;
    readonly screen: ConfirmScreen;
    readonly onCancel?: () => void;
  } | null = null;
  const showConfirm = (
    text: string,
    run: () => void,
    screen: ConfirmScreen = "game",
    onCancel?: () => void,
  ): void => {
    pendingConfirm = { dialog: { text }, run, screen, onCancel };
    render();
  };


  // REQ: coach_feedback - debug view showing exactly what the model got
  // and answered for feedback (and later hints). Local-only, never
  // persisted.
  let showCoachDebug = false;
  const renderCoachDebug = (): void => {
    const panel = options?.debugPanelElement;
    if (!panel) return;
    const sections: string[] = [];
    const renderSection = (title: string, debug: GameState["feedbackDebug"]): void => {
      if (debug === null) return;
      sections.push(
        [
          `== ${title} ==`,
          `Provider: ${debug.provider}${debug.cached ? " (cached)" : ""}`,
          "",
          "--- Prompt ---",
          debug.prompt,
          "",
          "--- Answer ---",
          debug.answer,
        ].join("\n"),
      );
    };
    if (showCoachDebug) {
      renderSection("Feedback", game.feedbackDebug);
      renderSection("Tips", game.coachDebug);
    }
    if (sections.length === 0) {
      panel.textContent = "";
      panel.style?.setProperty("display", "none");
      return;
    }
    panel.textContent = sections.join("\n\n");
    panel.style?.setProperty("display", "block");
  };

  const selectedSquare = (): string | null =>
    selected === null ? null : algebraic(selected.file, selected.row);

  const legalTargets = (): Position[] => {
    const from = selectedSquare();
    if (from === null || game.status !== "playing") return [];
    return analysis.moves
      .filter((move) => move.from === from)
      .map((move) => parseSquare(move.to));
  };

  const isLegalTarget = (file: number, row: number): boolean =>
    legalTargets().some((move) => move.file === file && move.row === row);

  let computerTimer: ReturnType<typeof setTimeout> | undefined;

  // REQ: coach_game - the two loading steps with the board locked: first
  // the spinner for the player's move comment, then the spinner for the
  // coach's reply. The first comment stays on screen when the second
  // loads; the lock lifts when the coach's move is shown.
  const COACH_THINKING_TEXT = "Coachen tänker…";
  let coachThinking: null | "player" | "coach" = null;
  const isCoachGame = (): boolean =>
    (game as unknown as { readonly coachGame?: unknown }).coachGame === true;
  // REQ: coach_pause - pausing stops only automatic coaching. The flag
  // lives for the ongoing game (a new game resets it); the generation
  // drops stale answers when pausing aborts an in-flight coach turn.
  let coachPaused = false;
  let coachGeneration = 0;
  let coachSilentFlight = false;
  // REQ: coach_pause - the pause survives reloading the same game: it
  // is stored per session and cleared on every new game.
  const coachPauseKey = `chess-coach-paused-v1:${options.initial.id}`;
  const writeCoachPause = (paused: boolean): void => {
    try {
      if (paused) viewStorage?.setItem(coachPauseKey, "1");
      else viewStorage?.removeItem(coachPauseKey);
    } catch {
      // Without storage the pause only lives in memory.
    }
  };
  try {
    coachPaused = viewStorage?.getItem(coachPauseKey) === "1";
  } catch {
    coachPaused = false;
  }

  // REQ: coach_game - the single active coach-text marking: one click
  // replaces the previous marking with the chip's own color, and
  // clicking the active chip again clears it. Local view state only.
  let activeCoachMarkKey: string | null = null;
  let activeCoachMark: CoachBoardMark | null = null;
  const onCoachMark = (mark: CoachMarkClick): void => {
    const next = nextCoachMarkId(activeCoachMarkKey, mark.key);
    activeCoachMarkKey = next;
    activeCoachMark = next === null ? null : { squares: mark.squares, color: mark.color };
    render();
  };

  interface CoachOpeningGoal {
    readonly familyName: string;
    readonly lineKey: string;
    readonly sans: readonly string[];
    readonly helpText: string;
  }
  const coachGoalOf = (): CoachOpeningGoal | null =>
    (game as unknown as { readonly coachOpeningGoal?: CoachOpeningGoal | null }).coachOpeningGoal ??
    null;

  // REQ: computer_reply_failsafe - a failed computer reply never locks
  // the game: the status row shows a clear error, the request retries a
  // few times, and undo/new game stay usable so no reload is ever needed.
  // Retries stop as soon as the position moves on (undo, redo, new game
  // or another move), tracked by the flight counter.
  const COMPUTER_REPLY_RETRIES = 4;
  const COMPUTER_REPLY_RETRY_TEXT = "Datorns drag misslyckades – försöker igen …";
  const COMPUTER_REPLY_FAILED_TEXT =
    "Datorns drag misslyckades. Ångra draget eller starta ett nytt parti.";
  let computerFlight = 0;
  let computerAttempts = 0;
  let computerError: string | null = null;

  const cancelComputerFlight = (): void => {
    computerFlight += 1;
    computerAttempts = 0;
    computerError = null;
  };

  interface ComputerSendCallbacks {
    readonly onSuccess: () => void;
    readonly onSuperseded: () => void;
    readonly onExhausted: () => void;
    readonly resend: () => void;
  }

  const continueComputerSend = (isCurrent: () => boolean, callbacks: ComputerSendCallbacks): void => {
    if (!isCurrent()) return;
    if (game.mode !== "vs-computer" || game.turn === game.humanColor || game.status !== "playing") {
      computerAttempts = 0;
      computerError = null;
      callbacks.onSuperseded();
      return;
    }
    if (computerAttempts >= COMPUTER_REPLY_RETRIES) {
      computerError = COMPUTER_REPLY_FAILED_TEXT;
      callbacks.onExhausted();
      return;
    }
    computerAttempts += 1;
    computerError = COMPUTER_REPLY_RETRY_TEXT;
    render();
    if (computerTimer !== undefined) clearTimeout(computerTimer);
    computerTimer = setTimeout(
      () => {
        computerTimer = undefined;
        if (isCurrent()) callbacks.resend();
      },
      options?.computerDelayMs ?? 400,
    );
  };

  const sendComputerAction = (
    action: ServerAction,
    isCurrent: () => boolean,
    callbacks: ComputerSendCallbacks,
  ): void => {
    void sender(action).then(
      (answer) => {
        if (!isCurrent()) return;
        if (answer !== null && adoptAnswer(answer)) {
          computerAttempts = 0;
          computerError = null;
          callbacks.onSuccess();
          return;
        }
        continueComputerSend(isCurrent, callbacks);
      },
      () => {
        if (!isCurrent()) return;
        continueComputerSend(isCurrent, callbacks);
      },
    );
  };

  // REQ: stockfish_engine, maia_engine - every computer reply is computed
  // on the server, whatever the opponent.
  const scheduleComputerMove = (): void => {
    if (computerTimer !== undefined) {
      clearTimeout(computerTimer);
      computerTimer = undefined;
    }
    cancelComputerFlight();
    if (game.mode === "vs-computer" && game.turn !== game.humanColor && game.status === "playing") {
      if (isCoachGame()) {
        runCoachTurn();
        return;
      }
      const flight = computerFlight;
      const isCurrent = (): boolean => flight === computerFlight;
      const callbacks: ComputerSendCallbacks = {
        onSuccess: () => {
          render();
          game = { ...game, animation: null };
          refreshHints();
        },
        onSuperseded: () => {
          render();
        },
        onExhausted: () => {
          render();
        },
        resend: () => sendComputerAction({ type: "computerMove" }, isCurrent, callbacks),
      };
      computerTimer = setTimeout(
        () => {
          computerTimer = undefined;
          if (isCurrent()) sendComputerAction({ type: "computerMove" }, isCurrent, callbacks);
        },
        options?.computerDelayMs ?? 400,
      );
    }
  };

  // REQ: coach_game - first the player's move comment, then the coach's
  // reply: each step shows its own spinner, the first text is never
  // overwritten, and the board stays locked until the reply is shown. A
  // missing player comment (coach to move first) goes straight to the
  // reply; a blocked step keeps the lock and the spinner.
  // REQ: coach_pause - a paused turn is one silent engine/book move
  // instead: no comment step, no wait, no new texts. The generation
  // drops answers that pausing (or a new game) aborted mid-flight.
  const runCoachTurn = (): void => {
    if (coachThinking !== null || coachSilentFlight) return;
    computerAttempts = 0;
    if (coachPaused) {
      coachSilentFlight = true;
      render();
      const gen = coachGeneration;
      const isCurrent = (): boolean => gen === coachGeneration;
      const callbacks: ComputerSendCallbacks = {
        onSuccess: () => {
          coachSilentFlight = false;
          render();
          game = { ...game, animation: null };
          refreshHints();
        },
        onSuperseded: () => {
          coachSilentFlight = false;
          render();
        },
        onExhausted: () => {
          coachSilentFlight = false;
          render();
        },
        resend: () => sendComputerAction({ type: "computerMove", silent: true }, isCurrent, callbacks),
      };
      sendComputerAction({ type: "computerMove", silent: true }, isCurrent, callbacks);
      return;
    }
    coachThinking = "player";
    render();
    const gen = coachGeneration;
    void sender({ type: "coachComment" }).then(
      (answer) => {
        if (gen !== coachGeneration) return;
        if (answer !== null) {
          if (!adoptAnswer(answer)) {
            coachThinking = null;
            render();
            return;
          }
          render();
          // REQ: coach_speech - the move comment starts reading at once,
          // without waiting for the coach's reply to land.
          speakCoachTexts(game.feedbackText);
        }
        coachThinking = "coach";
        render();
        const isCurrent = (): boolean => gen === coachGeneration;
        const callbacks: ComputerSendCallbacks = {
          onSuccess: () => {
            coachThinking = null;
            render();
            game = { ...game, animation: null };
            // REQ: coach_speech - the coach's reply follows as its own
            // utterance queued behind the comment, so it never cuts the
            // comment off; when the comment already ended it starts at once.
            queueCoachText(game.coachAdvice);
            refreshHints();
          },
          onSuperseded: () => {
            coachThinking = null;
            render();
          },
          onExhausted: () => {
            coachThinking = null;
            render();
          },
          resend: () => sendComputerAction({ type: "computerMove" }, isCurrent, callbacks),
        };
        sendComputerAction({ type: "computerMove" }, isCurrent, callbacks);
      },
      () => {
        if (gen !== coachGeneration) return;
        coachThinking = null;
        render();
      },
    );
  };

  // REQ: coach_feedback - fetch post-move feedback once the opponent
  // has replied: the prompt never contains client text and never any
  // facts about the current position. Stale answers are dropped by fen
  // comparison; failures keep previous feedback, which never marks the
  // move as helped.
  let feedbackFlight: string | null = null;
  const refreshFeedback = (): void => {
    // REQ: coach_pause - the settings feedback belongs to normal games
    // only: coach games get their training texts through the coach flow.
    if (isCoachGame() || !game.showFeedback || !feedbackTarget(game)) return;
    const fen = analysis.fen;
    if (game.feedbackFen === fen && game.feedbackText !== null) return;
    if (feedbackFlight === fen) return;
    feedbackFlight = fen;
    // REQ: opening_names - feedback carries the toggle so the prompt
    // names the before-move opening only with the toggle on.
    void fetchSessionFeedback(netFetch, options.initial.id, APP_BASE, 60000, game.showOpeningName).then((answer) => {
      if (feedbackFlight === fen) feedbackFlight = null;
      if (answer === null) return;
      if (analysis.fen !== fen) return;
      game = {
        ...game,
        feedbackText: answer.text,
        feedbackFen: fen,
        feedbackIsDemo: answer.fake,
        feedbackDebug: answer.debug,
        animation: null,
      };
      render();
      // REQ: coach_speech - normal-game feedback is read at once; coach
      // games read their training texts through the coach flow instead.
      if (!isCoachGame()) speakCoachTexts(answer.text);
    });
  };

  interface CachedHint {
    stockfishHint: string | null;
    maiaHint: string | null;
    hintEval: GameState["hintEval"];
    whiteVerdict: string | null;
    blackVerdict: string | null;
  }
  const hintCache = new Map<string, CachedHint>();
  const inflightHints = new Map<string, Promise<GameState>>();
  const hintKey = (fen: string): string => `${fen}|L${game.aiLevel}|M${game.maiaRating}`;
  const hintFlightKey = (fen: string): string =>
    `${hintKey(fen)}|S${game.showStockfishHints ? 1 : 0}|H${game.showMaiaHints ? 1 : 0}`;

  const refreshHints = (): void => {
    refreshFeedback();
    if (!game.showStockfishHints && !game.showMaiaHints) {
      return;
    }
    if (game.status !== "playing") return;
    const fen = analysis.fen;
    if (game.hintFen === fen) return;
    const key = hintKey(fen);
    const cached = hintCache.get(key);
    if (
      cached !== undefined &&
      (!game.showStockfishHints || cached.stockfishHint !== null) &&
      (!game.showMaiaHints || cached.maiaHint !== null)
    ) {
      game = {
        ...game,
        stockfishHint: cached.stockfishHint,
        maiaHint: cached.maiaHint,
        hintEval: cached.hintEval,
        whiteVerdict: cached.whiteVerdict,
        blackVerdict: cached.blackVerdict,
        hintFen: fen,
        animation: null,
      };
      render();
      refreshFeedback();
      return;
    }
    // REQ: stockfish_engine, maia_engine - hint analysis comes from the
    // server; the client merges the returned rows and caches by position.
    game = placeholderHints(game);
    render();
    const pending = game;
    const moves = analysis.moves;
    const rating = game.maiaRating;
    const flightKey = hintFlightKey(fen);
    let request = inflightHints.get(flightKey);
    if (request === undefined) {
      request = options.fetchAnalysis(fen).then((answer): GameState => {
        if (answer === null || answer.fen !== fen) return pending;
        const merged = mergeHintAnalysis(
          pending,
          moves,
          {
            stockfish:
              answer.stockfish === null
                ? null
                : { score: answer.stockfish.score, best: answer.stockfish.best },
            maia: answer.maia,
          },
          rating,
        );
        if (merged.fetched && merged.hintEval !== null) {
          recordEval(evalJournal, fen, merged.hintEval.score);
          saveEvalJournal(viewStorage, evalJournal);
        }
        return {
          ...pending,
          stockfishHint: merged.stockfishHint,
          maiaHint: merged.maiaHint,
          hintEval: merged.hintEval,
          whiteVerdict: merged.whiteVerdict,
          blackVerdict: merged.blackVerdict,
          hintFen: merged.fetched ? fen : pending.hintFen,
          animation: null,
        };
      });
      inflightHints.set(flightKey, request);
      const settle = (): void => {
        if (inflightHints.get(flightKey) === request) inflightHints.delete(flightKey);
      };
      void request.then(
        (next) => {
          settle();
          if (next.hintFen === fen) {
            hintCache.set(key, {
              stockfishHint: next.stockfishHint,
              maiaHint: next.maiaHint,
              hintEval: next.hintEval,
              whiteVerdict: next.whiteVerdict,
              blackVerdict: next.blackVerdict,
            });
          }
        },
        () => {
          settle();
        },
      );
    }
    void request.then(
      (next) => {
        if (next.hintFen !== fen || analysis.fen !== fen) return;
        game = {
          ...game,
          stockfishHint: next.stockfishHint,
          maiaHint: next.maiaHint,
          hintFen: next.hintFen,
          hintEval: next.hintEval,
          whiteVerdict: next.whiteVerdict,
          blackVerdict: next.blackVerdict,
          animation: null,
        };
        render();
        refreshFeedback();
      },
      (error: unknown) => {
        console.error("engine hint refresh failed", error);
        if (analysis.fen !== fen) return;
        game = markEnginesUnavailable(game);
        render();
        refreshFeedback();
      },
    );
  };

  const render = (): void => {
    const checkedKing = game.inCheck ? findKing(game.board, game.turn) : null;
    // REQ: control_hints, smart_hints - hints always use the human's point
    // of view against the computer, even on the computer's turn. Counts
    // come from the server payload; only the perspective mapping is local.
    const perspective = game.mode === "vs-computer" ? game.humanColor : game.turn;
    const enemy: Color = perspective === "white" ? "black" : "white";
    const counts = !game.hints
      ? null
      : game.smartHints
        ? analysis.counts[perspective]
        : analysis.rawCounts[perspective];
    // REQ: hint_layers - pins, hanging pieces, and best-capture arrows.
    // Each layer renders on its own switch, independently of Hints;
    // diff arrows join while hovering.
    const arrows: BoardArrow[] = [];
    if (game.showPins) {
      for (const pin of analysis.pins) {
        arrows.push({
          from: pin.pinner,
          to: pin.target,
          kind: pin.absolute ? "pin-absolute" : "pin-relative",
        });
      }
    }
    if (game.showThreats) {
      for (const threat of analysis.threatArrows[enemy]) {
        arrows.push({ from: threat.from, to: threat.to, kind: "threat" });
      }
    }
    const hover = hoverKey === null ? null : (analysis.hover[hoverKey] ?? null);
    if (hover !== null) {
      for (const line of hover.opened) {
        arrows.push({ from: line.from, to: line.to, kind: "line-opened" });
      }
      for (const line of hover.closed) {
        arrows.push({ from: line.from, to: line.to, kind: "line-closed" });
      }
    }
    const targets = legalTargets();
    // REQ: move_animation - the flight plays once: consume it here so no
    // later selection, hover, hint or takeback render replays it.
    const flight = game.animation;
    game = { ...game, animation: null };
    renderBoard(game.board, container, doc, {
      selected,
      legalTargets: targets,
      check: checkedKing,
      orientation: game.orientation,
      animation: flight,
      lastMove: game.lastMove,
      control: counts,
      coachMark: activeCoachMark,
      arrows,
      hanging: game.showHanging ? analysis.hanging[perspective] : [],
      overloaded: game.showOverload ? analysis.overload[perspective].map((o) => o.piece) : [],
      diff:
        hover === null
          ? null
          : {
              gain: [...hover.gain],
              lost: [...hover.lost],
              threats: [...hover.threats],
            },
      onSquareClick(file, row) {
        // REQ: computer_opponent - the board is locked on the
        // computer's turn: only the human's own pieces are ever
        // selectable, on the human's turn only, in every computer
        // mode (classic, Stockfish, Maia and coach, including the
        // paused silent reply and the boot after a reload with a
        // stored pause). Two-player games are unaffected.
        if (game.mode === "vs-computer" && game.turn !== game.humanColor) return;
        // REQ: coach_game - the board is locked for new moves during
        // both loading steps until the coach's move is shown.
        if (coachThinking !== null || coachSilentFlight) return;
        // REQ: server_analysis - a click on a legal target is a move
        // action for the server; selection and clearing stay local and
        // need no roundtrip.
        if (selected !== null && targets.some((move) => move.file === file && move.row === row)) {
          const from = algebraic(selected.file, selected.row);
          const to = algebraic(file, row);
          // REQ: player_profile - report which help layers and tips were
          // visible in the position and whether a hint had been shown
          // shown, so the server can mark the move clean or not.
          const moveFlags = {
            hints: game.hints,
            smartHints: game.smartHints,
            showPins: game.showPins,
            showHanging: game.showHanging,
            showThreats: game.showThreats,
            showOverload: game.showOverload,
            showStockfishHints: game.showStockfishHints,
            showMaiaHints: game.showMaiaHints,
            hoverShown: hoverKey !== null,
          };
          // REQ: coach_feedback - only a shown hint marks the move as
          // helped; shown feedback never does.
          const coachShown = game.coachAdvice !== null && game.coachFen === analysis.fen;
          // REQ: robustness - immediate feedback: clear the selection and
          // hover preview now instead of letting them linger (and flicker
          // under the mouse) until the server answers.
          // REQ: coach_game - the player's move clears the board marking
          // at once; the text chips stay clickable.
          selected = null;
          hoverKey = null;
          activeCoachMarkKey = null;
          activeCoachMark = null;
          render();
          void sender({ type: "move", from, to, flags: moveFlags, coachShown }).then((answer) => {
            if (!adoptAnswer(answer)) return;
            render();
            game = { ...game, animation: null };
            scheduleComputerMove();
            refreshHints();
          });
          return;
        }
        const piece = game.board[row]?.[file] ?? null;
        if (selected !== null && selected.file === file && selected.row === row) {
          selected = null;
        } else if (piece !== null && piece.color === game.turn && game.status === "playing") {
          selected = { file, row };
        } else {
          selected = null;
        }
        hoverKey = null;
        render();
      },
      onSquareHover(file, row) {
        // REQ: server_analysis - hover previews come from the payload, so
        // hovering stays instant with no network calls.
        // REQ: diff_preview - with the preview setting off, hovering never
        // previews; selection and legal-target dots are unaffected.
        if (!game.showPreview) {
          if (hoverKey !== null) {
            hoverKey = null;
            render();
          }
          return;
        }
        if (selected === null || game.status !== "playing") {
          if (hoverKey !== null) {
            hoverKey = null;
            render();
          }
          return;
        }
        if (!targets.some((move) => move.file === file && move.row === row)) {
          if (hoverKey !== null) {
            hoverKey = null;
            render();
          }
          return;
        }
        const key = `${algebraic(selected.file, selected.row)}${algebraic(file, row)}`;
        const next = key in analysis.hover ? key : null;
        if (next !== hoverKey) {
          hoverKey = next;
          render();
        }
      },
    });
    if (options?.frameOpponentElement && options?.frameTurnElement) {
      // REQ: mobile_board_layout - the left field follows the flip: it
      // always names the player shown on top; the right names the bare
      // turn. Rendering only, no game logic.
      const top = game.orientation === "black" ? "white" : "black";
      renderFrameTop(
        options.frameOpponentElement,
        options.frameTurnElement,
        frameOpponentLabel(game, top),
        frameTurnText(game.turn),
      );
    }
    if (options?.statusElement) {
      // REQ: mobile_board_layout - the row under the board shows only
      // check and the final result; while the game runs it stays empty
      // so it takes no space.
      // REQ: computer_reply_failsafe - a failed computer reply is the
      // one exception: the clear error text shows here until the reply
      // lands or the position moves on.
      const ended = game.status !== "playing";
      renderStatus(
        options.statusElement,
        computerError ??
          (ended || game.inCheck
            ? statusText({
                outcome: game.status,
                winner: game.winner,
                turn: game.turn,
                inCheck: game.inCheck,
              })
            : ""),
      );
    }
    if (options?.capturedElement) {
      renderCaptured(options.capturedElement, doc, analysis.captured);
    }
    if (options?.adaptiveNoteElement) {
      renderAdaptiveNote(options.adaptiveNoteElement, game.adaptiveNote);
    }
    if (options?.openingElement) {
      // REQ: opening_names - the row shows the known name with the
      // toggle on (even with Tips and feedback off) and stays empty
      // with the toggle off or no name. Rendering only: no game logic
      // here, and the name never marks a move as helped.
      renderOpeningName(options.openingElement, game.showOpeningName ? opening : null);
    }
    if (options?.practiceNoteElement) {
      // REQ: opening_knowledge - the drill status line under the
      // opening name. Rendering only: the server owns the drill.
      // REQ: coach_game - without a drill, a coach game shows the
      // book opening goal to play towards during the first moves.
      if (game.practice !== null) {
        renderPracticeNote(options.practiceNoteElement, game.practice);
      } else if (isCoachGame()) {
        renderCoachGoal(options.practiceNoteElement, coachGoalOf(), game.past.length);
      } else {
        options.practiceNoteElement.textContent = "";
      }
    }
    if (options?.drillAbortElement) {
      // REQ: opening_knowledge - the abort button shows only during
      // an ongoing drill.
      const ongoing = game.practice !== null && game.practice.status === "ongoing";
      options.drillAbortElement.style?.setProperty("display", ongoing ? "" : "none");
      options.drillAbortElement.disabled = !ongoing;
    }
    if (options?.resignElement) {
      renderResignButton(
        options.resignElement,
        game.adaptive === true && game.status === "playing",
        humanPlies() >= 1,
      );
    }
    // REQ: adaptive_opponent - the abort dialog renders on the setup
    // screen, the give-up dialog in the game view. Without setup
    // elements (tests, old callers) the setup dialog falls back to the
    // game-view elements and renders there.
    const setupDialog = options?.setupConfirmDialogElement ?? options?.confirmDialogElement;
    const setupText = options?.setupConfirmTextElement ?? options?.confirmTextElement;
    const gameDialog = options?.confirmDialogElement;
    const gameText = options?.confirmTextElement;
    if (setupDialog !== gameDialog || setupText !== gameText) {
      if (setupDialog && setupText) {
        renderConfirm(
          setupDialog,
          setupText,
          pendingConfirm?.screen === "setup" ? pendingConfirm.dialog : null,
        );
      }
      if (gameDialog && gameText) {
        renderConfirm(
          gameDialog,
          gameText,
          pendingConfirm?.screen === "game" ? pendingConfirm.dialog : null,
        );
      }
    } else if (gameDialog && gameText) {
      renderConfirm(gameDialog, gameText, pendingConfirm === null ? null : pendingConfirm.dialog);
    }
    if (options?.undoElement) {
      // REQ: coach_game - no takebacks mid-thought: undo waits until
      // the coach's move is shown.
      // REQ: coach_pause - same for a paused silent reply in flight.
      options.undoElement.disabled =
        game.past.length === 0 || coachThinking !== null || coachSilentFlight;
    }
    if (options?.redoElement) {
      options.redoElement.disabled =
        game.future.length === 0 || coachThinking !== null || coachSilentFlight;
    }
    if (options?.engineGraphElement) {
      // REQ: robustness - reserve graph space while its hints are on so
      // the first analysed position never pushes the board down.
      options.engineGraphElement.className = game.showStockfishHints ? "graph-on" : "";
      renderEvalGraph(
        options.engineGraphElement,
        doc,
        // REQ: eval_graph - plot journaled scores: the server clears
        // per-position hint data on every action.
        game.showStockfishHints ? evalGraphPoints(stateWithJournalEvals(game, evalJournal)) : [],
      );
    }
    if (options?.engineHintsElement) {
      // REQ: robustness - reserve hint-row space while any hint row is on
      // so rows arriving after each move never move the board.
      // REQ: coach_hint - the box opens for a shown hint too: hints have
      // no toggle of their own, so a visible level-1 or level-2 answer is
      // what keeps the box (and its coach row) on screen.
      // REQ: coach_game - the box also opens for the thinking spinners,
      // so each loading step is visible in the feedback area.
      const thinking = coachThinking !== null && isCoachGame();
      // REQ: coach_game - both coach texts stay on screen in training
      // games, without needing the feedback toggle.
      const coachFeedbackShown =
        game.feedbackText !== null && isCoachGame();
      const boxOpen =
        game.showStockfishHints ||
        game.showMaiaHints ||
        game.showFeedback ||
        game.coachAdvice !== null ||
        coachFeedbackShown ||
        thinking;
      options.engineHintsElement.className = boxOpen ? "hints-on" : "";
      const thinkingFeedback =
        thinking && coachThinking === "player" ? COACH_THINKING_TEXT : null;
      const thinkingCoach =
        thinking && coachThinking === "coach" ? COACH_THINKING_TEXT : null;
      renderEngineHints(
        options.engineHintsElement,
        doc,
        boxOpen
          ? {
              stockfish: game.showStockfishHints ? game.stockfishHint : null,
              maia: game.showMaiaHints ? game.maiaHint : null,
              coach:
                thinkingCoach ?? coachRowText(game.coachAdvice, game.coachIsDemo),
              feedback:
                thinkingFeedback ??
                (game.showFeedback || thinking || coachFeedbackShown
                  ? coachRowText(game.feedbackText, game.feedbackIsDemo)
                  : null),
            }
          : { stockfish: null, maia: null, coach: null, feedback: null },
        { onMark: onCoachMark, activeKey: activeCoachMarkKey },
      );
    }
    if (options?.autoFlipElement) {
      options.autoFlipElement.checked = game.autoFlip;
    }
    syncTipButton();
    syncPauseButton();
    if (options?.hintsElement) {
      options.hintsElement.checked = game.hints;
    }
    if (options?.previewElement) {
      options.previewElement.checked = game.showPreview === true;
    }
    if (options?.smartHintsElement) {
      options.smartHintsElement.checked = game.smartHints;
    }
    if (options?.pinsElement) {
      options.pinsElement.checked = game.showPins;
    }
    if (options?.hangingElement) {
      options.hangingElement.checked = game.showHanging;
    }
    if (options?.threatsElement) {
      options.threatsElement.checked = game.showThreats;
    }
    if (options?.overloadElement) {
      options.overloadElement.checked = game.showOverload;
    }
    renderCoachDebug();
  };

  const syncModeElement = (): void => {
    if (options?.modeElement) {
      options.modeElement.value = game.mode === "two-player" ? "two-player" : game.humanColor;
    }
  };
  const syncLevelElement = (): void => {
    if (options?.levelElement) {
      options.levelElement.value = String(game.aiLevel);
    }
  };
  const syncEngineElement = (): void => {
    if (options?.engineElement) {
      options.engineElement.value = game.opponent;
    }
  };
  const syncRatingElement = (): void => {
    if (options?.ratingElement) {
      options.ratingElement.value = String(game.maiaRating);
    }
  };
  // REQ: adaptive_opponent - the challenge picker follows the game.
  const syncChallengeElement = (): void => {
    if (options?.challengeElement) {
      options.challengeElement.value = game.adaptiveChallenge;
    }
  };
  const syncEngineHintToggles = (): void => {
    if (options?.sfHintsElement) {
      options.sfHintsElement.checked = game.showStockfishHints;
    }
    if (options?.maiaHintsElement) {
      options.maiaHintsElement.checked = game.showMaiaHints;
    }
    if (options?.feedbackHintsElement) {
      options.feedbackHintsElement.checked = game.showFeedback;
    }
    if (options?.speechToggleElement) {
      options.speechToggleElement.checked = game.coachSpeech;
    }
    // REQ: opening_names - the toggle sits with the other Engine advice
    // toggles: on for new games, off for saves from before it existed.
    if (options?.openingToggleElement) {
      options.openingToggleElement.checked = game.showOpeningName;
    }
  };

  // REQ: menu_screens - one visible screen at a time; every screen except
  // the main menu can go back to it.
  const screens: Record<ScreenName, ElementLike | null | undefined> = {
    menu: options?.menuScreenElement,
    setup: options?.setupScreenElement,
    settings: options?.settingsScreenElement,
    practice: options?.practiceScreenElement,
    about: options?.aboutScreenElement,
    game: options?.gameScreenElement,
    profile: options?.profileScreenElement,
  };
  const hasScreens = Object.values(screens).some((el) => el !== null && el !== undefined);
  const showScreen = (name: ScreenName): void => {
    if (!hasScreens) return;
    for (const [key, element] of Object.entries(screens) as [ScreenName, ElementLike | null | undefined][]) {
      element?.style?.setProperty("display", key === name ? "block" : "none");
    }
  };

  const setToggle = (patch: Partial<ViewPrefs>): void => {
    game = { ...game, ...patch };
    persistPrefs();
    render();
  };

  // REQ: control_hints
  if (options?.hintsElement) {
    const checkbox = options.hintsElement;
    checkbox.addEventListener("change", () => {
      setToggle({ hints: checkbox.checked === true });
    });
  }
  // REQ: diff_preview - the preview is a setting, off by default.
  if (options?.previewElement) {
    const checkbox = options.previewElement;
    checkbox.addEventListener("change", () => {
      setToggle({ showPreview: checkbox.checked === true });
      hoverKey = null;
      render();
    });
  }
  // REQ: smart_hints, hint_layers - one toggle per smart layer.
  const layerToggles: [ElementLike | null | undefined, (on: boolean) => Partial<ViewPrefs>][] = [
    [options?.smartHintsElement, (on) => ({ smartHints: on })],
    [options?.pinsElement, (on) => ({ showPins: on })],
    [options?.hangingElement, (on) => ({ showHanging: on })],
    [options?.threatsElement, (on) => ({ showThreats: on })],
    [options?.overloadElement, (on) => ({ showOverload: on })],
  ];
  for (const [element, patch] of layerToggles) {
    if (element === null || element === undefined) continue;
    const checkbox = element;
    checkbox.addEventListener("change", () => {
      setToggle(patch(checkbox.checked === true));
    });
  }
  // REQ: flip_board
  if (options?.flipElement) {
    const button = options.flipElement;
    button.addEventListener("click", () => {
      game = {
        ...game,
        orientation: game.orientation === "white" ? "black" : "white",
      };
      persistPrefs();
      render();
    });
  }
  if (options?.autoFlipElement) {
    const checkbox = options.autoFlipElement;
    checkbox.addEventListener("change", () => {
      const autoFlip = checkbox.checked === true;
      game = {
        ...game,
        autoFlip,
        orientation: autoFlip ? game.turn : game.orientation,
      };
      persistPrefs();
      render();
    });
  }
  // REQ: coach_hint - one press fetches the general hint, the next press
  // the concrete one, each its own cached call. The server owns the prompt;
  // the client only names the level.
  if (options?.tipElement) {
    const button = options.tipElement;
    button.addEventListener("click", () => {
      const fen = tipFen();
      const shown = tipShownLevel();
      if (shown >= 2) return;
      const level = shown + 1;
      const flight = `${fen}|${level}`;
      if (tipFlight === flight) return;
      tipFlight = flight;
      // REQ: opening_names - the hint carries the toggle so the prompt
      // names the current opening only with the toggle on.
      void fetchSessionHint(netFetch, options.initial.id, level, APP_BASE, 60000, game.showOpeningName).then((answer) => {
        if (tipFlight === flight) tipFlight = null;
        if (answer === null) return;
        if (tipFen() !== fen) return;
        game = {
          ...game,
          coachAdvice: answer.text,
          coachFen: fen,
          coachIsDemo: answer.fake,
          coachDebug: answer.debug,
          tipLevel: level,
          animation: null,
        };
        render();
        speakCoachTexts(answer.text);
      });
    });
  }
  // REQ: coach_pause - pausing stops only automatic coaching: shown
  // advice stays, an in-flight answer is aborted (its generation drops
  // it), and a silent engine/book move unblocks a coach turn caught
  // mid-thought. Resuming restarts the talking flow from the current
  // position. Manual Tips is a separate call and always works.
  if (options?.coachPauseElement) {
    const button = options.coachPauseElement;
    button.addEventListener("click", () => {
      if (!isCoachGame()) return;
      coachPaused = !coachPaused;
      writeCoachPause(coachPaused);
      coachGeneration += 1;
      if (coachPaused && coachThinking !== null) coachThinking = null;
      // REQ: coach_speech - pausing stops the voice at once.
      if (coachPaused) speaker.stop();
      render();
      if (
        game.status === "playing" &&
        game.turn !== game.humanColor &&
        coachThinking === null &&
        !coachSilentFlight
      ) {
        scheduleComputerMove();
      }
    });
  }
  // REQ: menu_screens - navigation between menu, setup, practice,
  // settings, about, and game. The new-game button starts play on the
  // game screen.
  if (options?.setupButtonElement) {
    const button = options.setupButtonElement;
    button.addEventListener("click", () => showScreen("setup"));
  }
  if (options?.continueButtonElement) {
    const button = options.continueButtonElement;
    button.addEventListener("click", () => showScreen("game"));
  }
  // REQ: opening_knowledge - the practice menu opens with fresh book
  // families so the drill picker can start at once.
  if (options?.practiceButtonElement) {
    const button = options.practiceButtonElement;
    button.addEventListener("click", () => {
      showScreen("practice");
      void refreshDrillFamilies();
    });
  }
  if (options?.settingsButtonElement) {
    const button = options.settingsButtonElement;
    button.addEventListener("click", () => {
      showScreen("settings");
    });
  }
  if (options?.aboutButtonElement) {
    const button = options.aboutButtonElement;
    button.addEventListener("click", () => showScreen("about"));
  }
  // REQ: player_profile - the menu opens the profile page, which loads
  // /api/profile and renders it read-only.
  // REQ: profile_history - the view store doubles as the graph selection
  // store so the checkbox choice survives reloads.
  if (options?.profileButtonElement) {
    const button = options.profileButtonElement;
    const loadProfile = options.getProfile ?? ((): Promise<ProfilePayload | null> => fetchProfilePayload(netFetch));
    button.addEventListener("click", () => {
      showScreen("profile");
      if (options?.profileElement) {
        const target = options.profileElement;
        const historyStorage = viewStorage ?? null;
        void loadProfile().then(
          (payload) =>
            renderProfile(target, doc, payload === null ? null : profileViewOf(payload), historyStorage),
          () => renderProfile(target, doc, null, historyStorage),
        );
      }
    });
  }
  for (const button of options?.backToMenuElements ?? []) {
    button.addEventListener("click", () => showScreen("menu"));
  }
  // REQ: takeback - step back and forth through the move history. Undoing
  // against the computer takes back the whole round so it is the human's
  // turn again; redoing hands a fresh reply to the computer if needed.
  if (options?.undoElement) {
    const button = options.undoElement;
    button.addEventListener("click", () => {
      // REQ: server_sessions - undo is a server action.
      void (async () => {
        let answer = await sender({ type: "undo" });
        while (
          answer !== null &&
          answer.analysis != null &&
          answer.state.mode === "vs-computer" &&
          answer.state.status === "playing" &&
          answer.state.turn !== answer.state.humanColor &&
          answer.state.past.length > 0
        ) {
          answer = await sender({ type: "undo" });
        }
        if (!adoptAnswer(answer)) return;
        // REQ: computer_reply_failsafe - a takeback moves past the failed
        // reply: drop its retries and clear the error.
        cancelComputerFlight();
        render();
        refreshHints();
      })();
    });
  }
  if (options?.redoElement) {
    const button = options.redoElement;
    button.addEventListener("click", () => {
      // REQ: server_sessions - redo is a server action.
      void sender({ type: "redo" }).then((answer) => {
        if (!adoptAnswer(answer)) return;
        render();
        scheduleComputerMove();
        refreshHints();
      });
    });
  }
  render();
  syncModeElement();
  syncLevelElement();
  syncEngineElement();
  syncRatingElement();
  syncChallengeElement();
  syncEngineHintToggles();
  showScreen("menu");
  // REQ: coach_game - a stored game with the removed coach opponent
  // cannot continue: name it plainly and offer the Öva screen, where
  // new training games start. The server also refuses its moves.
  if ((game.opponent as string) === "coach") {
    showConfirm(
      "Detta coachparti är sparat från den gamla motorlistan och kan inte fortsättas. Starta ett nytt coachparti under Öva?",
      () => showScreen("practice"),
    );
  }
  // REQ: computer_opponent
  if (options?.levelElement) {
    const select = options.levelElement;
    select.addEventListener("change", () => {
      game = { ...game, aiLevel: parseEngineLevel(Number(select.value)) };
      render();
      // REQ: server_sessions - the server owns the level; mirror it there.
      void sender({ type: "settings", patch: { aiLevel: game.aiLevel } });
    });
  }
  // REQ: adaptive_opponent - Ja runs the pending action for that
  // screen, Fortsätt spela drops it. Cancelling the setup abort goes
  // back to the ongoing game. Shared fallback elements answer for
  // either screen; the first handler consumes the pending action.
  // Without dedicated setup buttons (tests, old callers) the shared
  // game-view buttons answer for the setup dialog too.
  const ownsScreen = (clicked: ConfirmScreen, screen: ConfirmScreen): boolean => {
    if (clicked === screen) return true;
    if (screen === "setup") {
      return (
        options?.setupConfirmOkElement == null && options?.setupConfirmCancelElement == null
      );
    }
    return false;
  };
  const confirmOk = (clicked: ConfirmScreen): void => {
    const pending = pendingConfirm;
    if (pending === null || !ownsScreen(clicked, pending.screen)) return;
    pendingConfirm = null;
    render();
    pending.run();
  };
  const confirmCancel = (clicked: ConfirmScreen): void => {
    const pending = pendingConfirm;
    if (pending === null || !ownsScreen(clicked, pending.screen)) return;
    const onCancel = pending.onCancel;
    pendingConfirm = null;
    render();
    onCancel?.();
  };
  if (options?.confirmOkElement) {
    options.confirmOkElement.addEventListener("click", () => confirmOk("game"));
  }
  if (options?.confirmCancelElement) {
    options.confirmCancelElement.addEventListener("click", () => confirmCancel("game"));
  }
  if (options?.setupConfirmOkElement) {
    options.setupConfirmOkElement.addEventListener("click", () => confirmOk("setup"));
  }
  if (options?.setupConfirmCancelElement) {
    options.setupConfirmCancelElement.addEventListener("click", () => confirmCancel("setup"));
  }
  // REQ: new_game, computer_opponent - adopt a fresh server game:
  // the server owns the orientation, then the game screen shows.
  const afterNewGame = (answer: ServerSession | null): void => {
    if (answer === null || !adoptAnswer(answer)) return;
    // REQ: coach_game - a new game cancels any pending coach thought
    // and clears the coach-text board marking.
    coachThinking = null;
    // REQ: coach_pause - every new game starts with coaching on.
    coachPaused = false;
    writeCoachPause(false);
    coachGeneration += 1;
    coachSilentFlight = false;
    activeCoachMarkKey = null;
    activeCoachMark = null;
    // REQ: flip_board - a new computer game opens from the human's
    // side: the server owns the fresh orientation, not the stale
    // client view. Auto turn is untouched.
    if (answer.state.mode === "vs-computer") {
      game = { ...game, orientation: answer.state.orientation };
      persistPrefs();
    }
    render();
    syncModeElement();
    syncLevelElement();
    syncEngineElement();
    syncRatingElement();
    syncChallengeElement();
    showScreen("game");
    scheduleComputerMove();
    refreshHints();
  };
  // REQ: new_game, computer_opponent
  if (options?.newGameElement) {
    const button = options.newGameElement;
    const sendNewGame = (): void => {
      // REQ: server_sessions - a new game is a server action.
      const selection = options.modeElement?.value;
      const humanColor: Color = selection === "black" ? "black" : "white";
      const mode = selection === "two-player" || selection === undefined ? "two-player" : "vs-computer";
      void sender({
        type: "newGame",
        mode,
        humanColor,
        aiLevel: parseEngineLevel(Number(options.levelElement?.value)),
        opponent: options?.engineElement
          ? parseOpponentKind(options.engineElement.value)
          : game.opponent,
        maiaRating: options?.ratingElement
          ? parseMaiaRating(options.ratingElement.value)
          : game.maiaRating,
        challenge: options?.challengeElement
          ? parseChallenge(options.challengeElement.value)
          : game.adaptiveChallenge,
      }).then(afterNewGame);
    };
    button.addEventListener("click", () => {
      // REQ: adaptive_opponent - starting over mid-game with 4+ own
      // moves abandons the adaptive game, so the client confirms first
      // on the setup screen (Fortsätt spela goes back to the game).
      // The server still records the abandon; the confirm is presentation.
      if (game.adaptive === true && game.status === "playing" && humanPlies() >= 4) {
        showConfirm(
          "Partiet pågår. Avbryta och räkna det som förlust?",
          sendNewGame,
          "setup",
          () => showScreen("game"),
        );
        return;
      }
      sendNewGame();
    });
  }
  // REQ: adaptive_opponent - the give-up button in adaptive games: it
  // needs a move on the board and a confirmation, then resigns through
  // the server, which records the loss.
  if (options?.resignElement) {
    const button = options.resignElement;
    button.addEventListener("click", () => {
      if (game.adaptive !== true || game.status !== "playing" || humanPlies() < 1) return;
      showConfirm("Ge upp partiet? Det räknas som förlust.", () => {
        void sender({ type: "resign" }).then((answer) => {
          if (answer === null || !adoptAnswer(answer)) return;
          render();
          refreshHints();
        });
      });
    });
  }
  // REQ: engine_opponent
  if (options?.engineElement) {
    const select = options.engineElement;
    select.addEventListener("change", () => {
      // A new engine answers differently: drop cached strings and refetch.
      game = {
        ...game,
        opponent: parseOpponentKind(select.value),
        stockfishHint: null,
        maiaHint: null,
        hintFen: null,
      };
      render();
      // REQ: server_sessions - the server owns the opponent choice.
      void sender({ type: "settings", patch: { opponent: game.opponent } });
      scheduleComputerMove();
      refreshHints();
    });
  }
  // REQ: engine_opponent
  if (options?.ratingElement) {
    const select = options.ratingElement;
    select.addEventListener("change", () => {
      // A new rating changes Maia's answers: refetch on the same position.
      game = { ...game, maiaRating: parseMaiaRating(select.value), hintFen: null };
      render();
      // REQ: server_sessions - the server owns the rating.
      void sender({ type: "settings", patch: { maiaRating: game.maiaRating } });
      refreshHints();
    });
  }
  // REQ: engine_hints
  const hintToggles: [ElementLike | null | undefined, (on: boolean) => Partial<ViewPrefs>][] = [
    [options?.sfHintsElement, (on) => ({ showStockfishHints: on })],
    [options?.maiaHintsElement, (on) => ({ showMaiaHints: on })],
  ];
  for (const [element, patch] of hintToggles) {
    if (element === null || element === undefined) continue;
    const checkbox = element;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      game = {
        ...game,
        ...patch(on),
        stockfishHint: on ? game.stockfishHint : null,
        maiaHint: on ? game.maiaHint : null,
        hintFen: null,
      };
      persistPrefs();
      render();
      refreshHints();
    });
  }
  if (options?.coachDebugElement) {
    const checkbox = options.coachDebugElement;
    checkbox.addEventListener("change", () => {
      showCoachDebug = checkbox.checked === true;
      renderCoachDebug();
    });
  }

  // REQ: opening_names - the toggle gates the row and the coach
  // prompt additions. The known name needs no refetch, so flipping it
  // only re-renders; the next hint and feedback carry the new value.
  if (options?.openingToggleElement) {
    const checkbox = options.openingToggleElement;
    checkbox.addEventListener("change", () => {
      game = { ...game, showOpeningName: checkbox.checked === true };
      persistPrefs();
      render();
    });
  }

  // REQ: coach_feedback - the feedback toggle only gates its own row:
  // other hint rows keep their strings, and feedback refetches once the
  // opponent has replied.
  if (options?.feedbackHintsElement) {
    const checkbox = options.feedbackHintsElement;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      game = {
        ...game,
        showFeedback: on,
        feedbackText: on ? game.feedbackText : null,
        feedbackFen: on ? game.feedbackFen : null,
        feedbackIsDemo: on ? game.feedbackIsDemo : false,
        feedbackDebug: on ? game.feedbackDebug : null,
      };
      persistPrefs();
      render();
      refreshFeedback();
    });
  }
  // REQ: coach_speech - the read-aloud toggle persists like the other
  // view settings; turning it off stops the voice at once.
  if (options?.speechToggleElement) {
    const checkbox = options.speechToggleElement;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      game = { ...game, coachSpeech: on };
      persistPrefs();
      render();
      if (!on) speaker.stop();
    });
  }
  // REQ: opening_knowledge - the drill picker in the practice menu: the
  // book families, the recommended line for the picked color, and the
  // drill start as a vs-computer game carrying the drill spec. The
  // server resolves the line and plays the replies; a manual abort
  // ends the drill without recording the unplayed moves as misses.
  const drillStatus = (text: string): void => {
    if (options?.drillStatusElement) options.drillStatusElement.textContent = text;
  };
  const drillSelectValue = (element: ElementLike | null | undefined): string =>
    typeof element?.value === "string" ? element.value : "";
  const refreshDrillRecommendation = async (): Promise<void> => {
    const familyId = drillSelectValue(options?.drillFamilyElement);
    if (familyId === "") return;
    const color = drillSelectValue(options?.drillColorElement) === "black" ? "black" : "white";
    const detail = await fetchOpeningFamilyDetail(netFetch, familyId);
    if (detail === null) {
      drillStatus("Kunde inte ladda linjer för familjen.");
      return;
    }
    const pick = color === "black" ? detail.recommended.black : detail.recommended.white;
    const shown = pick ?? detail.mainLine;
    drillStatus(
      shown === null
        ? "Ingen linje att öva i familjen."
        : `Rekommenderad linje: ${shown.lineName} (${pick?.reason === "svagaste" ? "din svagaste" : "huvudlinje"}).`,
    );
  };
  const refreshDrillFamilies = async (): Promise<void> => {
    const select = options?.drillFamilyElement;
    if (select === null || select === undefined) return;
    const families = await fetchOpeningFamilies(netFetch);
    if (families === null) {
      drillStatus("Kunde inte ladda öppningsfamiljer.");
      return;
    }
    select.innerHTML = "";
    for (const family of families) {
      const option = doc.createElement("option");
      option.setAttribute("value", family.id);
      option.textContent = `${family.name} (${family.lines} linjer)`;
      select.appendChild(option);
    }
    if (families.length === 0) {
      drillStatus("Inga öppningsfamiljer i boken ännu.");
      return;
    }
    select.value = families[0].id;
    await refreshDrillRecommendation();
  };
  if (options?.drillFamilyElement) {
    options.drillFamilyElement.addEventListener("change", () => void refreshDrillRecommendation());
  }
  if (options?.drillColorElement) {
    options.drillColorElement.addEventListener("change", () => void refreshDrillRecommendation());
  }
  if (options?.drillStartElement) {
    const button = options.drillStartElement;
    button.addEventListener("click", () => {
      const familyId = drillSelectValue(options?.drillFamilyElement);
      if (familyId === "") {
        drillStatus("Välj en öppningsfamilj först.");
        return;
      }
      const humanColor: Color =
        drillSelectValue(options?.drillColorElement) === "black" ? "black" : "white";
      const lineSource = drillSelectValue(options?.drillLineElement) === "huvudlinje" ? "huvudlinje" : "rekommenderad";
      const drillMode = drillSelectValue(options?.drillModeElement) === "avbryt" ? "avbryt" : "fortsatt";
      drillStatus("Startar övning …");
      void sender({
        type: "newGame",
        mode: "vs-computer",
        humanColor,
        aiLevel: game.aiLevel,
        opponent: game.opponent,
        maiaRating: game.maiaRating,
        challenge: game.adaptiveChallenge,
        practice: { familyId, color: humanColor, mode: drillMode, lineSource },
      }).then((answer) => {
        if (answer === null) {
          drillStatus("Kunde inte starta övningen.");
          return;
        }
        drillStatus("");
        afterNewGame(answer);
      });
    });
  }
  if (options?.drillAbortElement) {
    const button = options.drillAbortElement;
    button.addEventListener("click", () => {
      if (game.practice === null || game.practice.status !== "ongoing") return;
      void sender({ type: "abortPractice" }).then((answer) => {
        if (answer === null || !adoptAnswer(answer)) return;
        render();
        scheduleComputerMove();
        refreshHints();
      });
    });
  }
  // REQ: coach_game - one button starts the training game: the model
  // picks the color, so the client's side is only a placeholder.
  const coachStatus = (text: string): void => {
    if (options?.coachStatusElement) options.coachStatusElement.textContent = text;
  };
  if (options?.coachStartElement) {
    const button = options.coachStartElement;
    button.addEventListener("click", () => {
      coachStatus("Startar coachparti …");
      void sender({
        type: "newGame",
        mode: "vs-computer",
        humanColor: game.humanColor,
        aiLevel: game.aiLevel,
        opponent: game.opponent,
        maiaRating: game.maiaRating,
        challenge: game.adaptiveChallenge,
        coach: true,
      }).then((answer) => {
        if (answer === null) {
          coachStatus("Kunde inte starta coachpartiet. Försök igen.");
          return;
        }
        coachStatus("");
        afterNewGame(answer);
      });
    });
  }
  scheduleComputerMove();
  // Fetch hints for a loaded game whose analysis is already in hand.
  refreshHints();
  // REQ: opening_knowledge - the drill picker needs the book families
  // before the practice menu opens.
  void refreshDrillFamilies();
  const stop = (): void => {
    if (computerTimer !== undefined) {
      clearTimeout(computerTimer);
      computerTimer = undefined;
    }
  };
  if (options?.getVersion && options?.onNewVersion && options?.pollIntervalMs) {
    const versionElement = options?.versionElement ?? null;
    const stopWatching = watchForUpdates({
      getVersion: options.getVersion,
      onNewVersion: options.onNewVersion,
      onVersion: versionElement ? (version) => renderVersion(versionElement, version) : undefined,
      pollIntervalMs: options.pollIntervalMs,
    });
    return () => {
      stop();
      stopWatching();
    };
  }
  return stop;
}
