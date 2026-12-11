// REQ: player_profile - the profile page: reached from the menu, it shows
// clean moves, the Maia rating, per-skill rates and the latest failures as
// small read-only boards; sparse skills say "för lite data".
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { startGame } from "../src/controller.ts";
import { profileViewOf } from "../src/session_client.ts";
import type { ProfilePayload } from "../src/session_client.ts";
import { createInitialBoard } from "../src/model.ts";
import type { Board } from "../src/model.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";
import { renderProfile } from "../src/view.ts";
import type { ProfileView } from "../src/view.ts";

interface Fake extends ElementLike {
  tag: string;
  display: string;
  children: Fake[];
  listeners: Record<string, (() => void)[]>;
  click(): void;
}

function makeEl(tag: string): Fake {
  const el = {
    tag,
    className: "",
    textContent: null as string | null,
    children: [] as Fake[],
    listeners: {} as Record<string, (() => void)[]>,
    innerHTML: "",
    checked: false,
    value: "",
    display: "",
    style: {
      setProperty(name: string, value: string): void {
        if (name === "display") el.display = value;
      },
    },
    appendChild(child: unknown): void {
      el.children.push(child as Fake);
    },
    setAttribute(): void {},
    addEventListener(type: string, listener: () => void): void {
      (el.listeners[type] ??= []).push(listener);
    },
    click(): void {
      for (const listener of el.listeners.click ?? []) listener();
    },
  };
  return el as Fake;
}

function text(el: Fake): string {
  const own = el.textContent ?? "";
  return own + el.children.map(text).join(" ");
}

function countClass(el: Fake, name: string): number {
  const self = el.className.split(" ").includes(name) ? 1 : 0;
  return self + el.children.reduce((sum, child) => sum + countClass(child, name), 0);
}

function findSvg(el: Fake): string {
  const own = el.innerHTML.includes("<svg") ? el.innerHTML : "";
  return own + el.children.map(findSvg).join("");
}

function findSelect(el: Fake): Fake {
  if (el.tag === "select") return el;
  for (const child of el.children) {
    try {
      return findSelect(child);
    } catch {
      // Not in this subtree.
    }
  }
  throw new Error("no select element rendered");
}

const doc: DocumentLike = { createElement: (tag: string) => makeEl(tag) };

function skillView(overrides: Partial<ProfileView["skills"][number]> = {}): ProfileView["skills"][number] {
  return {
    key: "pjassakerhet",
    name: "Pjässäkerhet",
    blurb: "Ställer du pjäserna säkert?",
    occasions: 12,
    rate: 0.75,
    recentRate: 0.8,
    recentN: 10,
    examples: [],
    ...overrides,
  };
}

function historyView(): ProfileView["history"] {
  return {
    points: [
      { game: 1, moves: 25, rating: 1400, uncertainty: 150, skills: { precision: null, pjassakerhet: null } },
      { game: 2, moves: 50, rating: 1600, uncertainty: 120, skills: { precision: 0.8, pjassakerhet: 0.7 } },
    ],
    skillKeys: ["pjassakerhet", "precision"],
  };
}

function profileView(): ProfileView {
  const board: Board = createInitialBoard();
  return {
    cleanMoves: 25,
    rating: 1600,
    uncertainty: 120,
    ratingMoves: 25,
    history: historyView(),
    skills: [
      skillView({
        examples: [{ board, played: "Sxd4 (springare c6 slår springare d4)", best: "e5 (bonde e7→e5)" }],
      }),
      skillView({ key: "se_hot", name: "Se hot", occasions: 3, rate: 1, recentRate: null, recentN: 3 }),
    ],
    adaptive: null,
    openings: null,
  };
}

describe("profile page rendering", () => {
  it("shows rating, skills and read-only example boards", () => {
    const container = makeEl("div");
    renderProfile(container, doc, profileView());
    const dump = text(container);
    assert.ok(dump.includes("Spelarprofil"), "page heading");
    assert.ok(dump.includes("25"), "clean move count");
    assert.ok(dump.includes("1600"), "rating estimate");
    assert.ok(dump.includes("Pjässäkerhet"), "skill name");
    assert.ok(dump.includes("75"), "overall rate as percent");
    assert.ok(
      dump.includes("Sxd4 (springare c6 slår springare d4)"),
      "played move in Swedish SAN",
    );
    assert.ok(dump.includes("För lite data"), "sparse skill says too little data");
    assert.equal(countClass(container, "square"), 64, "one small board with 64 squares");
    assert.equal(countClass(container, "profile-example"), 1, "one example");
  });

  it("says too little data without a rating and explains a load failure", () => {
    const container = makeEl("div");
    renderProfile(container, doc, { ...profileView(), rating: null, uncertainty: null, ratingMoves: 4 });
    assert.ok(text(container).includes("För lite data ännu"), "no rating yet");
    const failed = makeEl("div");
    renderProfile(failed, doc, null);
    assert.ok(text(failed).includes("Kunde inte ladda profilen"), "load failure explained");
  });

  // REQ: adaptive_opponent - the Motståndare section names the picked
  // level and result per game plus how the next level is computed, in
  // plain words with no internal keys.
  it("shows the Motståndare section with levels, results, and reasons", () => {
    const container = makeEl("div");
    renderProfile(container, doc, {
      ...profileView(),
      adaptive: {
        games: [
          { level: 1400, result: "win", reason: null, withUndo: true },
          { level: 1400, result: "loss", reason: "resigned", withUndo: false },
        ],
        explanation: [
          "Ankare: ~1400 (64 rena drag).",
          "Resultatjustering: +0 (max ±400).",
          "Senaste partierna: vinst, förlust.",
          "Nästa nivå: Lättare 1200 · Jämn 1400 · Svårare 1600.",
        ],
        tooLittleData: false,
      },
    });
    const dump = text(container);
    assert.ok(dump.includes("Motståndare"), "section heading");
    assert.ok(dump.includes("Maia 1400 – vinst (med ångra)"), "picked level, win, and undo flag");
    assert.ok(dump.includes("Maia 1400 – förlust (uppgivet)"), "picked level, loss, and reason");
    assert.ok(dump.includes("Ankare: ~1400"), "how the anchor works");
    assert.ok(dump.includes("Nästa nivå: Lättare 1200"), "how the next level works");
    assert.ok(!dump.includes("maia-adaptive"), "no internal opponent key");
    assert.ok(!dump.includes("easier"), "no internal challenge key");
  });

  it("skips the Motståndare section without adaptive data", () => {
    const container = makeEl("div");
    renderProfile(container, doc, profileView());
    assert.ok(!text(container).includes("Motståndare"), "no section without data");
  });

  // REQ: profile_history - the history graph: rating as the main curve
  // with a selectable skill curve, one point per game, sparse data as a
  // gap and never as zero.
  it("renders the ability-over-time graph with rating and a skill selector", () => {
    const container = makeEl("div");
    renderProfile(container, doc, profileView());
    const dump = text(container);
    assert.ok(dump.includes("Förmåga över tid"), "section heading");
    assert.ok(dump.includes("Rating"), "rating legend");
    assert.ok(dump.includes("Precision"), "default skill legend");
    const svg = findSvg(container);
    assert.ok(svg.includes("<svg"), "an svg graph is rendered");
    assert.ok(!svg.includes(",0 "), "sparse values are gaps, never zero lines");
  });

  it("explains an empty history instead of drawing axes", () => {
    const container = makeEl("div");
    renderProfile(container, doc, { ...profileView(), history: { points: [], skillKeys: [] } });
    assert.ok(text(container).includes("Ingen historik ännu"), "empty history explained");
    assert.equal(findSvg(container), "", "no graph without points");
  });

  // REQ: profile_history - the payload history maps to the view, and
  // payloads without history give no graph.
  it("maps payload history to the view and tolerates its absence", () => {
    const payload: ProfilePayload = {
      cleanMoves: 50,
      ratingEstimate: { rating: 1600, uncertainty: 120, moves: 50 },
      skills: {},
      history: {
        points: [
          { game: 1, moves: 25, rating: null, uncertainty: null, skills: { precision: null } },
          { game: 2, moves: 50, rating: 1600, uncertainty: 120, skills: { precision: 0.8 } },
        ],
      },
    };
    const view = profileViewOf(payload);
    assert.equal(view.history?.points.length, 2);
    assert.deepEqual(view.history?.skillKeys, ["pjassakerhet", "se_hot", "se_materialvinst", "se_matt", "precision"]);
    assert.equal(profileViewOf({ ...payload, history: undefined }).history, null);
  });

  it("switches the skill curve when another skill is selected", () => {
    const container = makeEl("div");
    renderProfile(container, doc, profileView());
    const select = findSelect(container);
    select.value = "pjassakerhet";
    for (const listener of select.listeners.change ?? []) listener();
    assert.ok(text(container).includes("Pjässäkerhet"), "skill legend follows the selection");
  });
});

describe("profile page navigation", () => {
  function rig(getProfile: () => Promise<ProfilePayload | null>) {
    const screens = { menu: makeEl("section"), profile: makeEl("section") };
    const profileButton = makeEl("button");
    const backButton = makeEl("button");
    const board = makeEl("div");
    const profileContainer = makeEl("div");
    const stop = startGame(board, doc, {
      menuScreenElement: screens.menu,
      profileScreenElement: screens.profile,
      profileButtonElement: profileButton,
      backToMenuElements: [backButton],
      profileElement: profileContainer,
      getProfile,
    });
    return { stop, screens, profileButton, backButton, profileContainer };
  }

  it("opens the profile screen from the menu and back again", async () => {
    const { stop, screens, profileButton, backButton, profileContainer } = rig(async () => null);
    try {
      assert.equal(screens.menu.display, "block");
      profileButton.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(screens.profile.display, "block");
      assert.equal(screens.menu.display, "none");
      assert.ok(text(profileContainer).includes("Kunde inte ladda profilen"));
      backButton.click();
      assert.equal(screens.menu.display, "block");
      assert.equal(screens.profile.display, "none");
    } finally {
      stop();
    }
  });

  it("loads the profile when the page opens", async () => {
    let calls = 0;
    const { stop, profileContainer } = rig(async () => {
      calls += 1;
      return {
        cleanMoves: 25,
        ratingEstimate: { rating: 1600, uncertainty: 120, moves: 25 },
        skills: {},
      };
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(calls, 0, "nothing loads before the page opens");
    } finally {
      stop();
    }
    const opened = rig(async () => ({
      cleanMoves: 25,
      ratingEstimate: { rating: 1600, uncertainty: 120, moves: 25 },
      skills: {},
    }));
    try {
      opened.profileButton.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.ok(text(opened.profileContainer).includes("1600"), "rating renders");
    } finally {
      opened.stop();
    }
  });
});
