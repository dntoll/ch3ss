// REQ: server_analysis - view preferences stay on the client, survive
// reloads through localStorage, and never break the boot: a missing or
// corrupt setup falls back instead of failing.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../src/controller.ts";
import type { StorageLike } from "../src/controller.ts";
import { loadViewPrefs, saveViewPrefs, viewPrefsOf } from "../src/view_prefs.ts";
import type { ViewPrefs } from "../src/view_prefs.ts";

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const store: Record<string, string> = { ...initial };
  return {
    getItem: (key: string) => (key in store ? store[key] : null),
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
  };
}

function throwingStorage(): StorageLike {
  const fail = (): never => {
    throw new Error("storage unavailable");
  };
  return { getItem: fail, setItem: fail, removeItem: fail };
}

const PREFS: ViewPrefs = {
  orientation: "black",
  autoFlip: true,
  hints: true,
  smartHints: false,
  showPins: true,
  showHanging: false,
  showThreats: true,
  showOverload: false,
  showStockfishHints: true,
  showMaiaHints: false,
  showFeedback: true,
  showPreview: true,
  showOpeningName: true,
  coachSpeech: true,
};

describe("view preferences", () => {
  it("extracts the fourteen view fields from the state", () => {
    assert.deepEqual(viewPrefsOf({ ...createGame(), ...PREFS }), PREFS);
  });

  it("round-trips through storage", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, PREFS);
    assert.deepEqual(loadViewPrefs(storage), PREFS);
  });

  it("returns null when nothing is stored", () => {
    assert.equal(loadViewPrefs(memoryStorage()), null);
  });

  it("returns null for corrupt JSON", () => {
    assert.equal(loadViewPrefs(memoryStorage({ "chess-view-prefs-v1": "not json{" })), null);
  });

  it("returns null for a bad orientation", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, PREFS);
    const raw = JSON.parse(storage.getItem("chess-view-prefs-v1") as string);
    raw.orientation = "sideways";
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.equal(loadViewPrefs(storage), null);
  });

  it("returns null when a flag is not boolean", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, PREFS);
    const raw = JSON.parse(storage.getItem("chess-view-prefs-v1") as string);
    raw.showPins = "yes";
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.equal(loadViewPrefs(storage), null);
  });

  it("keeps old saves missing the preview flag and defaults it to off", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, PREFS);
    const raw = JSON.parse(storage.getItem("chess-view-prefs-v1") as string);
    delete raw.showPreview;
    raw.hints = false;
    raw.showPins = false;
    raw.showThreats = false;
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.deepEqual(loadViewPrefs(storage), {
      ...PREFS,
      hints: false,
      showPins: false,
      showThreats: false,
      showPreview: false,
    });
  });

  it("returns null when the preview flag is not a boolean", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, PREFS);
    const raw = JSON.parse(storage.getItem("chess-view-prefs-v1") as string);
    raw.showPreview = "yes";
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.equal(loadViewPrefs(storage), null);
  });

  // REQ: coach_feedback - old setups with the coach toggle on get
  // feedback on; missing or non-boolean feedback flags stay off without
  // discarding the setup.
  it("migrates the old coach toggle to feedback", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, PREFS);
    const raw = JSON.parse(storage.getItem("chess-view-prefs-v1") as string);
    delete raw.showFeedback;
    raw.showCoachHints = true;
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.equal(loadViewPrefs(storage)?.showFeedback, true);
    raw.showCoachHints = false;
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.equal(loadViewPrefs(storage)?.showFeedback, false);
  });

  it("defaults a missing feedback flag to off without discarding the setup", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, PREFS);
    const raw = JSON.parse(storage.getItem("chess-view-prefs-v1") as string);
    delete raw.showFeedback;
    delete raw.showCoachHints;
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.deepEqual(loadViewPrefs(storage), { ...PREFS, showFeedback: false });
  });

  it("returns null when the feedback flag is not a boolean", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, PREFS);
    const raw = JSON.parse(storage.getItem("chess-view-prefs-v1") as string);
    raw.showFeedback = "yes";
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.equal(loadViewPrefs(storage), null);
  });

  it("survives throwing storage", () => {
    const storage = throwingStorage();
    assert.equal(loadViewPrefs(storage), null);
    assert.doesNotThrow(() => saveViewPrefs(storage, PREFS));
  });

  // REQ: opening_names - the toggle persists like the other view
  // toggles; old setups without the field stay off, and a non-boolean
  // value invalidates the setup.
  it("round-trips the opening-name toggle", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, { ...PREFS, showOpeningName: false });
    assert.equal(loadViewPrefs(storage)?.showOpeningName, false);
  });

  it("defaults a missing opening-name flag to off without discarding the setup", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, PREFS);
    const raw = JSON.parse(storage.getItem("chess-view-prefs-v1") as string);
    delete raw.showOpeningName;
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.deepEqual(loadViewPrefs(storage), { ...PREFS, showOpeningName: false });
  });

  it("returns null when the opening-name flag is not a boolean", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, PREFS);
    const raw = JSON.parse(storage.getItem("chess-view-prefs-v1") as string);
    raw.showOpeningName = "yes";
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.equal(loadViewPrefs(storage), null);
  });
});
