// REQ: opening_knowledge - game and drill recording through the session,
// forced book replies, manual abort, the families/lines endpoints and
// the openings section of the profile.
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createStore } = require("../server/sessions.js");
const openings = require("../server/openings.js");
const { handle, tempDir } = require("./server_helper.js");

const BOOK_TSV = [
  "eco\tname\tpgn",
  "B00\tKing's Pawn Game\t1. e4",
  "C20\tKing's Pawn Game\t1. e4 e5",
  "C50\tItalian Game\t1. e4 e5 2. Nf3 Nc6 3. Bc4",
  "C50\tItalian Game: Giuoco Piano\t1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3",
  "B40\tSicilian Defense\t1. e4 c5",
  "B90\tSicilian Defense: Najdorf\t1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6",
].join("\n");

const CLEAN_FLAGS = {
  hints: false,
  showPins: false,
  showHanging: false,
  showThreats: false,
  showOverload: false,
  showStockfishHints: false,
  showMaiaHints: false,
  hoverShown: false,
};

function scriptedEngines() {
  return {
    stockfish: {
      async analyse() {
        return { score: { cp: 10, mate: null }, best: null, lines: [] };
      },
      async play() {
        return { move: null };
      },
    },
    maia: {
      async analyse() {
        return { probs: [] };
      },
      async play() {
        return null;
      },
    },
  };
}

function bookStore(dir) {
  return createStore(path.join(dir, "sessions.db"), {
    engines: scriptedEngines(),
    openings: openings.buildBook(openings.parseTsv(BOOK_TSV)),
  });
}

async function move(store, id, from, to, flags = CLEAN_FLAGS) {
  const res = await handle({ method: "POST", url: `/api/sessions/${id}/actions` }, store, {
    type: "move",
    from,
    to,
    flags,
    coachShown: false,
  });
  assert.equal(res.status, 200);
  return JSON.parse(res.body);
}

async function newGame(store, id, body) {
  const res = await handle({ method: "POST", url: `/api/sessions/${id}/actions` }, store, {
    type: "newGame",
    ...body,
  });
  assert.equal(res.status, 200);
  return JSON.parse(res.body);
}

async function computerMove(store, id) {
  const res = await handle({ method: "POST", url: `/api/sessions/${id}/actions` }, store, {
    type: "computerMove",
  });
  assert.equal(res.status, 200);
  return JSON.parse(res.body);
}

describe("opening families and lines endpoints", () => {
  let dir;
  let store;

  beforeEach(() => {
    dir = tempDir();
    store = bookStore(dir);
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("lists one entry per played family with its line count", async () => {
    const res = await handle({ method: "GET", url: "/api/openings/families" }, store);
    assert.equal(res.status, 200);
    const families = JSON.parse(res.body);
    const italian = families.find((family) => family.id === "italian-game");
    assert.deepEqual(italian, { id: "italian-game", name: "Italian Game", lines: 2 });
    const sicilian = families.find((family) => family.id === "sicilian-defense");
    assert.equal(sicilian.lines, 2);
  });

  it("details one family with lines, main line and main-line recommendation", async () => {
    const res = await handle(
      { method: "GET", url: "/api/openings/lines?family=italian-game" },
      store,
    );
    assert.equal(res.status, 200);
    const detail = JSON.parse(res.body);
    assert.equal(detail.family.name, "Italian Game");
    assert.equal(detail.lines.length, 2);
    assert.equal(detail.mainLine.lineKey, "e4 e5 Nf3 Nc6 Bc4 Bc5 c3");
    assert.equal(detail.recommended.white.reason, "huvudlinje");
    assert.equal(detail.recommended.black.reason, "huvudlinje");
  });

  it("rejects missing and unknown families", async () => {
    const missing = await handle({ method: "GET", url: "/api/openings/lines" }, store);
    assert.equal(missing.status, 400);
    const unknown = await handle(
      { method: "GET", url: "/api/openings/lines?family=nope" },
      store,
    );
    assert.equal(unknown.status, 404);
  });

  it("answers empty families without a book and rejects drills", async () => {
    const plain = createStore(path.join(dir, "plain.db"), {
      engines: scriptedEngines(),
      openings: null,
    });
    try {
      const res = await handle({ method: "GET", url: "/api/openings/families" }, plain);
      assert.equal(res.status, 200);
      assert.deepEqual(JSON.parse(res.body), []);
      const id = (await plain.create()).id;
      const bad = await handle({ method: "POST", url: `/api/sessions/${id}/actions` }, plain, {
        type: "newGame",
        mode: "vs-computer",
        humanColor: "white",
        opponent: "classic",
        practice: {
          familyId: "italian-game",
          color: "white",
          mode: "avbryt",
          lineSource: "huvudlinje",
        },
      });
      assert.equal(bad.status, 400);
    } finally {
      plain.close();
    }
  });
});

describe("opening game recording", () => {
  let dir;
  let store;
  let id;

  beforeEach(async () => {
    dir = tempDir();
    store = bookStore(dir);
    id = (await store.create()).id;
    await newGame(store, id, {
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 1,
      opponent: "classic",
    });
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("records a clean book move per family plus the global total", async () => {
    await move(store, id, "e2", "e4");
    await store.waitForProfile();
    const profile = await store.getProfile();
    assert.equal(profile.openings.parti.total.all.occasions, 1);
    assert.equal(profile.openings.parti.total.all.bookHits, 1);
    assert.equal(profile.openings.parti.total.all.bookRate, 1);
    const family = profile.openings.parti.families.find(
      (entry) => entry.name === "King's Pawn Game",
    );
    assert.equal(family.all.occasions, 1);
    assert.equal(family.white.occasions, 1);
    assert.equal(family.black.occasions, 0);
    assert.equal(typeof profile.openings.parti.total.all.avgLossCp, "number");
    assert.equal(profile.openings.ovning.total.all.occasions, 0);
  });

  it("records an off-book move as a miss", async () => {
    await move(store, id, "d2", "d4");
    await store.waitForProfile();
    const profile = await store.getProfile();
    assert.equal(profile.openings.parti.total.all.occasions, 1);
    assert.equal(profile.openings.parti.total.all.bookHits, 0);
  });

  it("ignores unclean moves and undone occasions", async () => {
    await move(store, id, "e2", "e4", { ...CLEAN_FLAGS, showThreats: true });
    await store.waitForProfile();
    assert.equal((await store.getProfile()).openings.parti.total.all.occasions, 0);
  });

  it("drops the occasion when the move is undone", async () => {
    await move(store, id, "e2", "e4");
    const undone = await handle(
      { method: "POST", url: `/api/sessions/${id}/actions` },
      store,
      { type: "undo" },
    );
    assert.equal(undone.status, 200);
    await store.waitForProfile();
    assert.equal((await store.getProfile()).openings.parti.total.all.occasions, 0);
  });
});

describe("opening drill", () => {
  let dir;
  let store;
  let id;

  beforeEach(async () => {
    dir = tempDir();
    store = bookStore(dir);
    id = (await store.create()).id;
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function startDrill(overrides = {}) {
    return newGame(store, id, {
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 1,
      opponent: "classic",
      practice: {
        familyId: "italian-game",
        color: "white",
        mode: "avbryt",
        lineSource: "huvudlinje",
        ...overrides,
      },
    });
  }

  it("plays the whole book line with automatic replies and records ovning", async () => {
    let session = await startDrill();
    assert.equal(session.state.practice.status, "ongoing");
    assert.equal(session.state.practice.totalPlayerPlies, 4);
    for (const [from, to] of [["e2", "e4"], ["g1", "f3"], ["f1", "c4"], ["c2", "c3"]]) {
      session = await move(store, id, from, to);
      assert.equal(session.state.practice.lastAttempt.bookHit, true);
      if (session.state.practice.status === "ongoing") {
        session = await computerMove(store, id);
      }
    }
    assert.equal(session.state.practice.status, "done-complete");
    await store.waitForProfile();
    const profile = await store.getProfile();
    assert.equal(profile.openings.ovning.total.all.occasions, 4);
    assert.equal(profile.openings.ovning.total.all.bookRate, 1);
    const family = profile.openings.ovning.families.find((entry) => entry.id === "italian-game");
    assert.equal(family.all.occasions, 4);
    // Drill moves never feed the skill profile or the game statistics.
    assert.equal(profile.cleanMoves, 0);
    assert.equal(profile.openings.parti.total.all.occasions, 0);
  });

  it("avbryt ends the drill on the first deviation", async () => {
    await startDrill();
    const session = await move(store, id, "d2", "d4");
    assert.equal(session.state.practice.lastAttempt.bookHit, false);
    assert.equal(session.state.practice.lastAttempt.expectedSan, "e4");
    assert.equal(session.state.practice.status, "done-deviation");
    await store.waitForProfile();
    const profile = await store.getProfile();
    assert.equal(profile.openings.ovning.total.all.occasions, 1);
    assert.equal(profile.openings.ovning.total.all.bookHits, 0);
  });

  it("fortsatt shows the right move and keeps playing", async () => {
    await startDrill({ mode: "fortsatt" });
    const session = await move(store, id, "d2", "d4");
    assert.equal(session.state.practice.lastAttempt.bookHit, false);
    assert.equal(session.state.practice.lastAttempt.expectedSan, "e4");
    assert.equal(session.state.practice.status, "ongoing");
  });

  it("manual abort ends the drill without misses for unplayed moves", async () => {
    await startDrill();
    await move(store, id, "e2", "e4");
    const aborted = await handle(
      { method: "POST", url: `/api/sessions/${id}/actions` },
      store,
      { type: "abortPractice" },
    );
    assert.equal(aborted.status, 200);
    assert.equal(JSON.parse(aborted.body).state.practice.status, "aborted");
    const again = await handle(
      { method: "POST", url: `/api/sessions/${id}/actions` },
      store,
      { type: "abortPractice" },
    );
    assert.equal(again.status, 422);
    await store.waitForProfile();
    assert.equal((await store.getProfile()).openings.ovning.total.all.occasions, 1);
  });

  it("rejects invalid drill specs", async () => {
    const bad = await handle({ method: "POST", url: `/api/sessions/${id}/actions` }, store, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      opponent: "classic",
      practice: { familyId: "nope", color: "white", mode: "avbryt", lineSource: "huvudlinje" },
    });
    assert.equal(bad.status, 400);
  });

  it("plays black drills with an automatic first reply", async () => {
    await newGame(store, id, {
      mode: "vs-computer",
      humanColor: "black",
      aiLevel: 1,
      opponent: "classic",
      practice: {
        familyId: "sicilian-defense",
        color: "black",
        mode: "avbryt",
        lineSource: "huvudlinje",
      },
    });
    const replied = await computerMove(store, id);
    assert.equal(replied.state.lastMoveSan, "e4");
    const session = await move(store, id, "c7", "c5");
    assert.equal(session.state.practice.lastAttempt.bookHit, true);
  });
});
