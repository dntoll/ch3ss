// REQ: server_analysis - the thin client. It owns no game logic: every
// position-changing action is posted to the server and the complete answer
// (position plus render payload) is adopted and drawn. Analysis displays
// (control, pins, hanging pieces, threats, overloads, hover previews) and
// legal targets all come from the payload, so hovering and selecting need
// no network calls and no analysis or motor code ships in this bundle.
import { algebraic, parseSquare } from "./analysis/squares.ts";
import type { Color, Position } from "./model.ts";
import { findKing } from "./model.ts";
import type { GameState, OpponentKind, StartGameOptions } from "./controller.ts";
import {
  analyzingProgress,
  engineComputerMove,
  evalGraphPoints,
  markEnginesUnavailable,
  placeholderHints,
  refreshEngineHints,
} from "./engine_client.ts";
import type { EngineHintDeps } from "./engine_client.ts";
import type { Engine } from "./engines/types.ts";
import { coachRequestFor, fetchCoachAdvice } from "./coach.ts";
import { parseEngineLevel, parseMaiaRating, parseOpponentKind } from "./option_parsers.ts";
import type { PositionPayload } from "./position_payload.ts";
import { watchForUpdates } from "./session_client.ts";
import type { ServerAction, ServerSession } from "./session_client.ts";
import { loadViewPrefs, saveViewPrefs, viewPrefsOf } from "./view_prefs.ts";
import type { ViewPrefs } from "./view_prefs.ts";
import {
  renderBoard,
  renderCaptured,
  renderEngineHints,
  renderEvalGraph,
  renderStatus,
  renderVersion,
  statusText,
} from "./view.ts";
import type { BoardArrow, DocumentLike, ElementLike } from "./view.ts";

export type ThinSender = (action: ServerAction) => Promise<ServerSession | null>;

export type ThinClientOptions = Omit<
  StartGameOptions,
  "storage" | "serverSend" | "initialState"
> & {
  readonly sender: ThinSender;
  readonly initial: ServerSession;
  readonly viewStorage?: StartGameOptions["storage"];
};

// REQ: menu_screens - one visible screen at a time; every screen except
// the main menu can go back to it.
export type ScreenName = "menu" | "setup" | "settings" | "about" | "game";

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
  let game: GameState = { ...options.initial.state, ...(storedPrefs ?? {}) };
  let analysis: PositionPayload = options.initial.analysis;
  let selected: Position | null = null;
  let hoverKey: string | null = null;
  const viewStorage = options.viewStorage ?? null;

  const persistPrefs = (): void => {
    if (viewStorage) saveViewPrefs(viewStorage, viewPrefsOf(game));
  };

  // REQ: server_analysis - adopt a server-validated answer: the
  // authoritative game plus the client's own view setup and selection.
  const adoptAnswer = (answer: ServerSession | null): boolean => {
    if (answer === null || answer.analysis == null) {
      console.warn("server action failed; keeping the last known position");
      return false;
    }
    game = { ...answer.state, ...viewPrefsOf(game) };
    analysis = answer.analysis;
    selected = null;
    hoverKey = null;
    return true;
  };

  const sender = options.sender;
  const engineFor = (kind: OpponentKind): Engine | null =>
    kind === "classic" ? null : (options?.createEngine?.(kind) ?? null);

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
  const singleRetries = new Set<string>();
  const commitComputerReply = (move: { fromFile: number; fromRow: number; toFile: number; toRow: number } | null): void => {
    if (move === null) {
      // A dead worker must not stall the game silently: name it and retry
      // once per position, then wait for the next user action.
      if (!singleRetries.has(analysis.fen)) {
        singleRetries.add(analysis.fen);
        game = markEnginesUnavailable(game);
        render();
        computerTimer = setTimeout(() => {
          computerTimer = undefined;
          scheduleComputerMove();
        }, 3000);
        return;
      }
      game = markEnginesUnavailable(game);
      render();
      return;
    }
    void sender({
      type: "move",
      from: algebraic(move.fromFile, move.fromRow),
      to: algebraic(move.toFile, move.toRow),
    }).then((answer) => {
      if (!adoptAnswer(answer)) return;
      render();
      game = { ...game, animation: null };
      refreshHints();
    });
  };

  const scheduleEngineMove = (engine: Engine): void => {
    if (computerTimer !== undefined) {
      clearTimeout(computerTimer);
      computerTimer = undefined;
    }
    engine.stop();
    const fen = analysis.fen;
    const pending = game;
    computerTimer = setTimeout(
      () => {
        computerTimer = undefined;
        void engineComputerMove(pending, engine).then((move) => {
          if (analysis.fen !== fen) return;
          commitComputerReply(move);
        });
      },
      options?.computerDelayMs ?? 400,
    );
  };

  const scheduleComputerMove = (): void => {
    if (computerTimer !== undefined) {
      clearTimeout(computerTimer);
      computerTimer = undefined;
    }
    if (game.mode === "vs-computer" && game.turn !== game.humanColor && game.status === "playing") {
      if (game.opponent === "classic") {
        void sender({ type: "computerMove" }).then((answer) => {
          if (!adoptAnswer(answer)) return;
          render();
          game = { ...game, animation: null };
          refreshHints();
        });
        return;
      }
      const engine = engineFor(game.opponent);
      if (engine !== null) {
        scheduleEngineMove(engine);
      }
    }
  };

  // REQ: coach_teacher - fetch the teacher answer for the live position.
  let coachFlight: string | null = null;
  const refreshCoach = (): void => {
    if (!game.showCoachHints || game.status !== "playing") return;
    const fen = analysis.fen;
    if (game.coachFen === fen && game.coachAdvice !== null) return;
    if (coachFlight === fen) return;
    coachFlight = fen;
    const request = coachRequestFor(
      fen,
      game.turn === "white" ? "w" : "b",
      game.lastMoveSan,
      game.stockfishHint,
      game.maiaHint,
    );
    void fetchCoachAdvice(request).then((text) => {
      if (coachFlight === fen) coachFlight = null;
      if (text === null) return;
      if (analysis.fen !== fen) return;
      game = { ...game, coachAdvice: text, coachFen: fen, animation: null };
      render();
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
    if (!game.showStockfishHints && !game.showMaiaHints) {
      refreshCoach();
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
      refreshCoach();
      return;
    }
    let deps: EngineHintDeps;
    try {
      deps = {
        stockfish: game.showStockfishHints ? engineFor("stockfish") : null,
        maia: game.showMaiaHints ? engineFor("maia") : null,
      };
    } catch (error) {
      console.error("engine hint setup failed", error);
      game = markEnginesUnavailable(game);
      render();
      refreshCoach();
      return;
    }
    if (deps.stockfish === null && deps.maia === null) return;
    game = placeholderHints(game);
    render();
    const pending = game;
    const moves = analysis.moves;
    const flightKey = hintFlightKey(fen);
    let request = inflightHints.get(flightKey);
    if (request === undefined) {
      const onProgress = (depthSeen: number, depthTarget: number): void => {
        if (analysis.fen !== fen || game.hintFen === fen) return;
        game = { ...game, stockfishHint: analyzingProgress(depthSeen, depthTarget), animation: null };
        render();
      };
      request = refreshEngineHints(pending, moves, deps, onProgress);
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
        refreshCoach();
      },
      (error: unknown) => {
        console.error("engine hint refresh failed", error);
        if (analysis.fen !== fen) return;
        game = markEnginesUnavailable(game);
        render();
        refreshCoach();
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
    renderBoard(game.board, container, doc, {
      selected,
      legalTargets: targets,
      check: checkedKing,
      orientation: game.orientation,
      animation: game.animation,
      lastMove: game.lastMove,
      control: counts,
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
        // REQ: server_analysis - a click on a legal target is a move
        // action for the server; selection and clearing stay local and
        // need no roundtrip.
        if (selected !== null && targets.some((move) => move.file === file && move.row === row)) {
          const from = algebraic(selected.file, selected.row);
          void sender({ type: "move", from, to: algebraic(file, row) }).then((answer) => {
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
    if (options?.statusElement) {
      renderStatus(
        options.statusElement,
        statusText({
          outcome: game.status,
          winner: game.winner,
          turn: game.turn,
          inCheck: game.inCheck,
        }),
      );
    }
    if (options?.capturedElement) {
      renderCaptured(options.capturedElement, doc, analysis.captured);
    }
    if (options?.undoElement) {
      options.undoElement.disabled = game.past.length === 0;
    }
    if (options?.redoElement) {
      options.redoElement.disabled = game.future.length === 0;
    }
    if (options?.engineGraphElement) {
      renderEvalGraph(
        options.engineGraphElement,
        doc,
        game.showStockfishHints ? evalGraphPoints(game) : [],
      );
    }
    if (options?.engineHintsElement) {
      renderEngineHints(
        options.engineHintsElement,
        doc,
        game.showStockfishHints || game.showMaiaHints || game.showCoachHints
          ? {
              stockfish: game.showStockfishHints ? game.stockfishHint : null,
              maia: game.showMaiaHints ? game.maiaHint : null,
              coach: game.showCoachHints ? game.coachAdvice : null,
            }
          : { stockfish: null, maia: null, coach: null },
      );
    }
    if (options?.autoFlipElement) {
      options.autoFlipElement.checked = game.autoFlip;
    }
    if (options?.hintsElement) {
      options.hintsElement.checked = game.hints;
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
  const syncEngineHintToggles = (): void => {
    if (options?.sfHintsElement) {
      options.sfHintsElement.checked = game.showStockfishHints;
    }
    if (options?.maiaHintsElement) {
      options.maiaHintsElement.checked = game.showMaiaHints;
    }
    if (options?.coachHintsElement) {
      options.coachHintsElement.checked = game.showCoachHints;
    }
  };

  // REQ: menu_screens - one visible screen at a time; every screen except
  // the main menu can go back to it.
  const screens: Record<ScreenName, ElementLike | null | undefined> = {
    menu: options?.menuScreenElement,
    setup: options?.setupScreenElement,
    settings: options?.settingsScreenElement,
    about: options?.aboutScreenElement,
    game: options?.gameScreenElement,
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
  // REQ: menu_screens - navigation between menu, setup, settings, about,
  // and game. The new-game button starts play on the game screen.
  if (options?.setupButtonElement) {
    const button = options.setupButtonElement;
    button.addEventListener("click", () => showScreen("setup"));
  }
  if (options?.continueButtonElement) {
    const button = options.continueButtonElement;
    button.addEventListener("click", () => showScreen("game"));
  }
  if (options?.settingsButtonElement) {
    const button = options.settingsButtonElement;
    button.addEventListener("click", () => showScreen("settings"));
  }
  if (options?.aboutButtonElement) {
    const button = options.aboutButtonElement;
    button.addEventListener("click", () => showScreen("about"));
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
        options?.stopEngines?.();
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
        options?.stopEngines?.();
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
  syncEngineHintToggles();
  showScreen("menu");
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
  // REQ: new_game, computer_opponent
  if (options?.newGameElement) {
    const button = options.newGameElement;
    button.addEventListener("click", () => {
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
      }).then((answer) => {
        if (!adoptAnswer(answer)) return;
        options?.stopEngines?.();
        render();
        syncModeElement();
        syncLevelElement();
        syncEngineElement();
        syncRatingElement();
        showScreen("game");
        scheduleComputerMove();
        refreshHints();
      });
    });
  }
  // REQ: engine_opponent
  if (options?.engineElement) {
    const select = options.engineElement;
    select.addEventListener("change", () => {
      options?.stopEngines?.();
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
  // REQ: coach_teacher - the teacher toggle only gates its own row: other
  // hint rows keep their strings, and the advice refetches per position.
  if (options?.coachHintsElement) {
    const checkbox = options.coachHintsElement;
    checkbox.addEventListener("change", () => {
      const on = checkbox.checked === true;
      game = {
        ...game,
        showCoachHints: on,
        coachAdvice: on ? game.coachAdvice : null,
        coachFen: on ? game.coachFen : null,
      };
      persistPrefs();
      render();
      refreshCoach();
    });
  }
  scheduleComputerMove();
  // Fetch hints for a loaded game whose analysis is already in hand.
  refreshHints();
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
