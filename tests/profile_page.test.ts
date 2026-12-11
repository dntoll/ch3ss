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
  attrs: Record<string, string>;
  props: Record<string, string>;
  click(): void;
  fire(type: string): void;
}

function makeEl(tag: string): Fake {
  const el = {
    tag,
    className: "",
    textContent: null as string | null,
    children: [] as Fake[],
    listeners: {} as Record<string, (() => void)[]>,
    attrs: {} as Record<string, string>,
    props: {} as Record<string, string>,
    _html: "",
    get innerHTML(): string {
      return this._html;
    },
    set innerHTML(value: string) {
      // Mirror the real DOM: replacing the markup drops the children.
      this._html = value;
      this.children.length = 0;
    },
    checked: false,
    value: "",
    display: "",
    style: {
      setProperty(name: string, value: string): void {
        el.props[name] = value;
        if (name === "display") el.display = value;
      },
    },
    appendChild(child: unknown): void {
      el.children.push(child as Fake);
    },
    setAttribute(name: string, value: string): void {
      el.attrs[name] = value;
    },
    getAttribute(name: string): string | null {
      return el.attrs[name] ?? null;
    },
    addEventListener(type: string, listener: () => void): void {
      (el.listeners[type] ??= []).push(listener);
    },
    click(): void {
      for (const listener of el.listeners.click ?? []) listener();
    },
    fire(type: string): void {
      for (const listener of el.listeners[type] ?? []) listener();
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

function findInputs(el: Fake): Fake[] {
  const own = el.tag === "input" && el.attrs.type === "checkbox" ? [el] : [];
  return own.concat(el.children.flatMap(findInputs));
}

function legendColors(el: Fake): { text: string; color: string }[] {
  const own =
    el.tag === "span" && (el.textContent ?? "").startsWith("—")
      ? [{ text: el.textContent ?? "", color: el.props.color ?? "" }]
      : [];
  return own.concat(el.children.flatMap(legendColors));
}

function strokeColors(svg: string): string[] {
  return [...svg.matchAll(/stroke="(#[0-9a-fA-F]{6})"/g)].map((match) => match[1].toLowerCase());
}

function makeStorage(initial: Record<string, string> = {}): {
  data: Record<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
} {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
    removeItem: (key: string) => {
      delete data[key];
    },
  };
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
      {
        game: 1,
        moves: 25,
        rating: 1400,
        uncertainty: 150,
        skills: { pjassakerhet: null, se_hot: null, se_materialvinst: null, se_matt: null, precision: null },
      },
      {
        game: 2,
        moves: 50,
        rating: 1600,
        uncertainty: 120,
        skills: { pjassakerhet: 0.7, se_hot: 0.6, se_materialvinst: 0.5, se_matt: 0.9, precision: 0.8 },
      },
      {
        game: 3,
        moves: 75,
        rating: 1700,
        uncertainty: 100,
        skills: { pjassakerhet: 0.75, se_hot: 0.65, se_materialvinst: 0.55, se_matt: 0.85, precision: 0.82 },
      },
    ],
    skillKeys: ["pjassakerhet", "se_hot", "se_materialvinst", "se_matt", "precision"],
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
  // with one curve per checked skill, one point per game, sparse data as
  // a gap and never as zero.
  it("renders the ability-over-time graph with rating and skill checkboxes", () => {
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

  // REQ: profile_history - five checkboxes replace the old dropdown:
  // every skill is selected by default, each in its own fixed color
  // that matches its legend entry.
  it("shows one checked checkbox per skill, each in its own legend color", () => {
    const container = makeEl("div");
    renderProfile(container, doc, profileView());
    const boxes = findInputs(container);
    assert.equal(boxes.length, 5, "one checkbox per skill");
    assert.ok(boxes.every((box) => box.checked), "all five skills selected by default");
    const legend = legendColors(container);
    assert.equal(legend.length, 6, "rating plus one entry per skill");
    const skillColors = legend.slice(1).map((entry) => entry.color);
    assert.equal(new Set(skillColors).size, 5, "each skill has its own color");
    assert.ok(!skillColors.includes(legend[0].color), "no skill shares the rating color");
    const strokes = strokeColors(findSvg(container));
    for (const color of skillColors) {
      assert.ok(strokes.includes(color), `legend color ${color} matches a drawn curve`);
    }
  });

  it("hides a skill when its checkbox is unchecked and keeps the rating", () => {
    const container = makeEl("div");
    renderProfile(container, doc, profileView());
    const before = legendColors(container).slice(1).map((entry) => entry.color);
    const boxes = findInputs(container);
    const hidden = boxes[1];
    hidden.checked = false;
    hidden.fire("change");
    const legend = legendColors(container);
    assert.equal(legend.length, 5, "unchecked skill leaves the legend");
    assert.ok(!legend.map((entry) => entry.color).includes(before[1]), "its color is gone");
    const strokes = strokeColors(findSvg(container));
    assert.ok(strokes.includes(legend[0].color), "rating curve stays");
    assert.ok(!strokes.includes(before[1]), "unchecked curve is hidden");
    assert.ok(text(container).includes("Pjässäkerhet"), "other skills stay");
  });

  it("shows only the rating when every skill is unchecked", () => {
    const container = makeEl("div");
    renderProfile(container, doc, profileView());
    for (const box of findInputs(container)) {
      box.checked = false;
      box.fire("change");
    }
    const legend = legendColors(container);
    assert.equal(legend.length, 1, "only the rating legend remains");
    assert.ok(text(container).includes("Rating"), "rating legend stays");
  });

  it("persists the checkbox selection between visits", () => {
    const storage = makeStorage();
    const first = makeEl("div");
    renderProfile(first, doc, profileView(), storage);
    const boxes = findInputs(first);
    boxes[0].checked = false;
    boxes[0].fire("change");
    assert.ok(
      Object.values(storage.data).some((raw) => raw.includes("se_hot")),
      "selection is stored",
    );
    const second = makeEl("div");
    renderProfile(second, doc, profileView(), storage);
    const restored = findInputs(second);
    assert.equal(restored.length, 5, "all checkboxes render again");
    assert.equal(restored[0].checked, false, "unchecked skill stays unchecked");
    assert.ok(restored.slice(1).every((box) => box.checked), "other skills stay checked");
    const restoredLegend = legendColors(second);
    assert.equal(restoredLegend.length, 5, "hidden skill leaves the legend");
    assert.ok(
      restoredLegend.every((entry) => !entry.text.includes("Pjässäkerhet")),
      "hidden skill has no legend entry",
    );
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
