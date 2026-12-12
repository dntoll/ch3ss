// REQ: opening_knowledge - the visible drill and profile trend: the
// practice note in the game, the openings section of the profile page,
// the drill picker fetches, and the practice action shape.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderPracticeNote, renderProfile } from "../src/view.ts";
import type { DocumentLike, ElementLike, ProfileView } from "../src/view.ts";
import {
  fetchOpeningFamilies,
  fetchOpeningFamilyDetail,
  postSessionAction,
  profileViewOf,
} from "../src/session_client.ts";
import type { PracticeState } from "../src/controller.ts";

interface FakeEl extends ElementLike {
  children: FakeEl[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  styles: Record<string, string>;
  click(): void;
}

function makeEl(): FakeEl {
  const listeners: Record<string, (() => void)[]> = {};
  const children: FakeEl[] = [];
  const attrs: Record<string, string> = {};
  const styles: Record<string, string> = {};
  let html = "";
  return {
    className: "",
    textContent: null,
    value: "",
    checked: false,
    disabled: false,
    get innerHTML() {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      children.length = 0;
    },
    style: { setProperty: (name: string, value: string) => void (styles[name] = value) },
    appendChild: (child: ElementLike) => void children.push(child as FakeEl),
    setAttribute: (name: string, value: string) => void (attrs[name] = value),
    addEventListener: (type: string, listener: () => void) => void (listeners[type] ??= []).push(listener),
    children,
    attrs,
    listeners,
    styles,
    click: () => void (listeners["click"] ?? []).forEach((listener) => listener()),
  };
}

function makeDoc(): DocumentLike {
  return { createElement: () => makeEl() as unknown as ElementLike };
}

function textOf(el: FakeEl): string {
  const own = el.textContent ?? "";
  return own + el.children.map((child) => textOf(child)).join(" ");
}

function practice(overrides: Partial<PracticeState> = {}): PracticeState {
  return {
    familyId: "italian-game",
    familyName: "Italian Game",
    lineKey: "e4 e5 Nf3 Nc6 Bc4",
    lineName: "Italian Game",
    sans: ["e4", "e5", "Nf3", "Nc6", "Bc4"],
    playerColor: "white",
    mode: "fortsatt",
    totalPlayerPlies: 3,
    playerPliesDone: 1,
    status: "ongoing",
    lastAttempt: null,
    ...overrides,
  };
}

describe("practice note", () => {
  it("stays empty without a drill", () => {
    const el = makeEl();
    renderPracticeNote(el, null);
    assert.equal(el.textContent, "");
  });

  it("shows family, color and progress while ongoing", () => {
    const el = makeEl();
    renderPracticeNote(el, practice());
    assert.match(el.textContent ?? "", /Italian Game/);
    assert.match(el.textContent ?? "", /vit/);
    assert.match(el.textContent ?? "", /1\/3/);
  });

  it("praises a book move and names the expected move after a deviation", () => {
    const good = makeEl();
    renderPracticeNote(
      good,
      practice({ lastAttempt: { bookHit: true, expectedSan: "Nf3", playedSan: "Nf3" } }),
    );
    assert.match(good.textContent ?? "", /boken/);

    const bad = makeEl();
    renderPracticeNote(
      bad,
      practice({ lastAttempt: { bookHit: false, expectedSan: "Bc4", playedSan: "d4" } }),
    );
    assert.match(bad.textContent ?? "", /Bc4/);
  });

  it("announces a finished or aborted drill", () => {
    const done = makeEl();
    renderPracticeNote(done, practice({ status: "done-complete" }));
    assert.match(done.textContent ?? "", /klar/i);

    const deviated = makeEl();
    renderPracticeNote(deviated, practice({ status: "done-deviation" }));
    assert.match(deviated.textContent ?? "", /avvikelse/i);

    const aborted = makeEl();
    renderPracticeNote(aborted, practice({ status: "aborted" }));
    assert.match(aborted.textContent ?? "", /avbruten/i);
  });
});

function openingsPayload() {
  const stat = (occasions: number, bookRate: number | null, recentBookRate: number | null) => ({
    occasions,
    bookHits: occasions,
    bookRate,
    recentBookRate,
    recentN: Math.min(occasions, 20),
    avgLossCp: 12,
    recentAvgLossCp: 10,
  });
  const split = (occasions: number, bookRate: number | null, recentBookRate: number | null) => ({
    white: stat(occasions, bookRate, recentBookRate),
    black: { ...stat(0, null, null), recentN: 0 },
    all: stat(occasions, bookRate, recentBookRate),
  });
  return {
    parti: {
      total: split(30, 0.8, 0.9),
      families: [{ id: "italian-game", name: "Italian Game", ...split(30, 0.8, 0.9) }],
    },
    ovning: {
      total: split(0, null, null),
      families: [],
    },
  };
}

function profileView(): ProfileView {
  return profileViewOf({
    cleanMoves: 0,
    ratingEstimate: { rating: null, uncertainty: null, moves: 0 },
    skills: {},
    openings: openingsPayload(),
  });
}

describe("profile openings section", () => {
  it("shows the global total plus one row per family, games and practice apart", () => {
    const container = makeEl();
    renderProfile(container, makeDoc(), profileView());
    const text = textOf(container);
    assert.match(text, /Öppningskunskap/);
    assert.match(text, /Italian Game/);
    assert.match(text, /Partier/);
    assert.match(text, /Övning/);
    assert.match(text, /80 %/);
  });

  it("says plainly when nothing is recorded yet", () => {
    const container = makeEl();
    renderProfile(container, makeDoc(), profileViewOf({
      cleanMoves: 0,
      ratingEstimate: { rating: null, uncertainty: null, moves: 0 },
      skills: {},
      openings: null,
    }));
    assert.doesNotMatch(textOf(container), /Öppningskunskap/);
  });
});

describe("drill placement", () => {
  it("puts the practice note under the opening row and the picker in the practice menu", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const game = html.slice(html.indexOf('id="screen-game"'));
    const statusAt = game.indexOf('id="status"');
    const openingAt = game.indexOf('id="opening"');
    const noteAt = game.indexOf('id="practice-note"');
    const graphAt = game.indexOf('id="eval-graph"');
    assert.ok(statusAt !== -1 && openingAt !== -1 && noteAt !== -1 && graphAt !== -1);
    assert.ok(statusAt < openingAt && openingAt < noteAt && noteAt < graphAt);
    assert.ok(game.includes('id="drill-abort"'), "abort button in the game controls");
    const menu = html.slice(html.indexOf('id="screen-menu"'), html.indexOf('id="screen-game"'));
    assert.ok(menu.includes('id="goto-practice"'), "menu has an Öva button");
    const practiceAt = html.indexOf('id="screen-practice"');
    assert.ok(practiceAt !== -1, "practice screen exists");
    const practice = html.slice(practiceAt, html.indexOf("</section>", practiceAt));
    for (const id of ["drill-family", "drill-color", "drill-line", "drill-mode", "drill-start", "drill-status"]) {
      assert.ok(practice.includes(`id="${id}"`), `practice menu has ${id}`);
    }
    assert.ok(practice.includes('id="practice-menu"'), "practice menu has a back button");
    const settingsAt = html.indexOf('id="screen-settings"');
    const settings = html.slice(settingsAt, html.indexOf("</section>", settingsAt));
    for (const id of ["drill-family", "drill-color", "drill-line", "drill-mode", "drill-start", "drill-status"]) {
      assert.ok(!settings.includes(`id="${id}"`), `settings no longer has ${id}`);
    }
  });
});

describe("drill family auto-select", () => {
  it("selects the first family and shows its recommended line", async () => {
    const { default: fs } = await import("node:fs");
    const { default: os } = await import("node:os");
    const { default: path } = await import("node:path");
    const { createStore } = await import("../server/sessions.js");
    const { startClientGame } = await import("../src/client_game.ts");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-drill-"));
    const store = createStore(path.join(dir, "sessions.db"));
    try {
      const id = (await store.create()).id;
      const record = await store.get(id);
      assert.ok(record !== null && record.analysis);
      const fetchFn = (async (url: string) => {
        if (url === "/api/openings/families") {
          return {
            ok: true,
            json: async () => [
              { id: "italian-game", name: "Italian Game", lines: 2 },
              { id: "sicilian-defense", name: "Sicilian Defense", lines: 3 },
            ],
          };
        }
        assert.equal(url, "/api/openings/lines?family=italian-game");
        return {
          ok: true,
          json: async () => ({
            family: { id: "italian-game", name: "Italian Game" },
            lines: [{ key: "e4 e5", eco: "C50", name: "Italian Game", sans: ["e4", "e5"] }],
            mainLine: { lineKey: "e4 e5", lineName: "Italian Game" },
            recommended: {
              white: { lineKey: "e4 e5", lineName: "Italian Game", reason: "huvudlinje" },
              black: null,
            },
          }),
        };
      }) as unknown as typeof fetch;
      const family = makeEl();
      family.value = "";
      const color = makeEl();
      color.value = "white";
      const status = makeEl();
      const container = makeEl();
      const stop = startClientGame(container, makeDoc(), {
        sender: async () => null,
        initial: { id, state: record.state, analysis: record.analysis },
        fetchAnalysis: async () => null,
        fetchFn,
        drillFamilyElement: family,
        drillColorElement: color,
        drillStatusElement: status,
      } as Parameters<typeof startClientGame>[2]);
      try {
        for (let i = 0; i < 50 && (family.value !== "italian-game" || !status.textContent?.includes("Rekommenderad linje")); i++) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        assert.equal(family.value, "italian-game");
        assert.match(status.textContent ?? "", /Rekommenderad linje/);
      } finally {
        stop();
      }
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("opening picker fetches", () => {
  it("reads families and one family detail", async () => {
    const fetchFn = (async (url: string) => {
      if (url === "/api/openings/families") {
        return { ok: true, json: async () => [{ id: "italian-game", name: "Italian Game", lines: 2 }] };
      }
      assert.equal(url, "/api/openings/lines?family=italian-game");
      return {
        ok: true,
        json: async () => ({
          family: { id: "italian-game", name: "Italian Game" },
          lines: [{ key: "e4 e5", eco: "C50", name: "Italian Game", sans: ["e4", "e5"] }],
          mainLine: { lineKey: "e4 e5", lineName: "Italian Game" },
          recommended: {
            white: { lineKey: "e4 e5", lineName: "Italian Game", reason: "huvudlinje" },
            black: null,
          },
        }),
      };
    }) as unknown as typeof fetch;
    const families = await fetchOpeningFamilies(fetchFn);
    assert.equal(families?.[0]?.id, "italian-game");
    const detail = await fetchOpeningFamilyDetail(fetchFn, "italian-game");
    assert.equal(detail?.mainLine?.lineKey, "e4 e5");
  });

  it("resolves to null when the server cannot answer", async () => {
    const failing = (async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
    assert.equal(await fetchOpeningFamilies(failing), null);
    assert.equal(await fetchOpeningFamilyDetail(failing, "italian-game"), null);
  });

  it("sends the drill spec with a new game", async () => {
    let body = "";
    const fetchFn = (async (_url: string, init?: { body?: string }) => {
      body = init?.body ?? "";
      return { ok: true, json: async () => ({ id: "s", state: {} }) };
    }) as unknown as typeof fetch;
    await postSessionAction(fetchFn, "s", {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      practice: { familyId: "italian-game", color: "white", mode: "fortsatt", lineSource: "rekommenderad" },
    });
    const sent = JSON.parse(body) as { practice?: { familyId?: string } };
    assert.equal(sent.practice?.familyId, "italian-game");
  });
});
