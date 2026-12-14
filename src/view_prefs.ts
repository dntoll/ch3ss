// REQ: server_analysis - view-only preferences stay on the client. They
// are reapplied over every server-provided position so adopting the
// authoritative state never flips the user's toggles or board orientation,
// and they persist in localStorage so a reload keeps the view setup.
// Importing this module pulls in no game logic, so the client bundle can
// use it freely.
import type { Color } from "./model.ts";
import type { GameState, StorageLike } from "./controller.ts";

export interface ViewPrefs {
  readonly orientation: Color;
  readonly autoFlip: boolean;
  readonly hints: boolean;
  readonly smartHints: boolean;
  readonly showPins: boolean;
  readonly showHanging: boolean;
  readonly showThreats: boolean;
  readonly showOverload: boolean;
  readonly showStockfishHints: boolean;
  readonly showMaiaHints: boolean;
  readonly showFeedback: boolean;
  readonly showPreview: boolean;
  readonly showOpeningName: boolean;
  // REQ: coach_speech - the read-aloud toggle. Off by default: old
  // saves without the flag stay silent.
  readonly coachSpeech: boolean;
}

export function viewPrefsOf(state: GameState): ViewPrefs {
  return {
    orientation: state.orientation,
    autoFlip: state.autoFlip,
    hints: state.hints,
    smartHints: state.smartHints,
    showPins: state.showPins,
    showHanging: state.showHanging,
    showThreats: state.showThreats,
    showOverload: state.showOverload,
    showStockfishHints: state.showStockfishHints,
    showMaiaHints: state.showMaiaHints,
    showFeedback: state.showFeedback,
    showPreview: state.showPreview,
    showOpeningName: state.showOpeningName,
    coachSpeech: state.coachSpeech,
  };
}

const VIEW_PREFS_KEY = "chess-view-prefs-v1";

function isBool(value: unknown): value is boolean {
  return value === true || value === false;
}

// REQ: server_analysis - a missing or corrupt view setup falls back to the
// server position untouched instead of failing the boot.
export function loadViewPrefs(storage: StorageLike): ViewPrefs | null {
  let raw: string | null;
  try {
    raw = storage.getItem(VIEW_PREFS_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (data.orientation !== "white" && data.orientation !== "black") return null;
    for (const key of [
      "autoFlip",
      "hints",
      "smartHints",
      "showPins",
      "showHanging",
      "showThreats",
      "showOverload",
      "showStockfishHints",
      "showMaiaHints",
    ] as const) {
      if (!isBool(data[key])) return null;
    }
    // REQ: diff_preview - the preview toggle defaults to off: saves from
    // before the setting existed have no value and keep the rest, while
    // a non-boolean value still invalidates the setup.
    if (data.showPreview !== undefined && !isBool(data.showPreview)) return null;
    // REQ: coach_feedback - old setups with the coach toggle on get
    // feedback on; a missing field stays off like other new toggles.
    if (data.showFeedback !== undefined && !isBool(data.showFeedback)) return null;
    const showFeedback =
      data.showFeedback === true || (data.showFeedback === undefined && data.showCoachHints === true);
    // REQ: opening_names - old setups without the toggle stay off;
    // a non-boolean value still invalidates the setup.
    if (data.showOpeningName !== undefined && !isBool(data.showOpeningName)) return null;
    // REQ: coach_speech - old setups without the toggle stay off; a
    // non-boolean value still invalidates the setup.
    if (data.coachSpeech !== undefined && !isBool(data.coachSpeech)) return null;
    return {
      orientation: data.orientation,
      autoFlip: data.autoFlip as boolean,
      hints: data.hints as boolean,
      smartHints: data.smartHints as boolean,
      showPins: data.showPins as boolean,
      showHanging: data.showHanging as boolean,
      showThreats: data.showThreats as boolean,
      showOverload: data.showOverload as boolean,
      showStockfishHints: data.showStockfishHints as boolean,
      showMaiaHints: data.showMaiaHints as boolean,
      showFeedback,
      showPreview: data.showPreview === true,
      showOpeningName: data.showOpeningName === true,
      coachSpeech: data.coachSpeech === true,
    };
  } catch {
    return null;
  }
}

export function saveViewPrefs(storage: StorageLike, prefs: ViewPrefs): void {
  try {
    storage.setItem(VIEW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Storage unavailable: the view setup lives only in memory.
  }
}
