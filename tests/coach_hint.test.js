// REQ: coach_hint - the hint levels share the facts but not the prompt:
// level 1 is themes only (no moves, squares, or FEN), level 2 names
// threats but never the best move's SAN or target square. A leaking
// answer is retried once with a sharpened instruction and otherwise
// replaced by a fixed text; rejections are never shown or cached.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const coach = require("../server/coach.js");

function input(overrides = {}) {
  return {
    sessionId: "s1",
    fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1",
    history: [{ san: "e4", from: "e2", to: "e4", piece: { type: "pawn", color: "white" }, captured: null }],
    stockfish: {
      score: { cp: 35, mate: null },
      best: { from: "e7", to: "e5" },
      lines: [{ multipv: 3, depth: 10, score: { cp: 35, mate: null }, pv: ["e7e5"] }],
    },
    position: {
      toMove: "black",
      inCheck: false,
      outcome: "playing",
      material: null,
      chances: {
        checks: [],
        captures: [{ san: "dxe5", from: "d6", to: "e5", gain: 1 }],
        mateIn1: [],
        mateIn2: [],
      },
      opponentThreats: null,
      xrays: [],
    },
    lastMove: null,
    bestMove: { san: "e5", from: "e7", to: "e5" },
    bestLine: [{ san: "e5", from: "e7", to: "e5" }],
    bestDetail: {
      san: "e5",
      from: "e7",
      to: "e5",
      capture: null,
      attacks: [],
      protects: [],
      isCheck: false,
      isMate: false,
    },
    maia: { probs: [{ san: "e5", move: "e7e5", from: "e7", to: "e5", probability: 0.45 }] },
    recents: [],
    facts: {
      hanging: { white: [], black: [] },
      unprotected: { white: [], black: [] },
      pins: [],
      threats: { white: [], black: [] },
      overload: { white: [], black: [] },
    },
    level: 3,
    humanColor: "white",
    opponent: "classic",
    maiaRating: 1500,
    mode: "vs-computer",
    profile: null,
    ...overrides,
  };
}

describe("hint prompts", () => {
  it("level 1 and 2 give different prompts", () => {
    const first = coach.buildHintPrompt(input(), 1);
    const second = coach.buildHintPrompt(input(), 2);
    assert.notEqual(first, second);
    assert.match(first, /allmänna tipset/);
    assert.match(second, /Mer tips/);
  });

  it("level 1 contains no moves, squares, or FEN", () => {
    const prompt = coach.buildHintPrompt(input(), 1);
    assert.ok(!prompt.includes("Ställning (FEN"), "no FEN line");
    assert.ok(!prompt.includes("Bästa linjen"), "no best line");
    assert.ok(!prompt.includes("Bästa draget"), "no best move detail");
    assert.ok(!/[a-h][1-8]/.test(prompt), "no square anywhere");
    assert.ok(!prompt.includes("O-O"), "no castling");
    assert.ok(!prompt.includes("Maia"), "no Maia moves");
    assert.ok(!prompt.includes("Tidigare ställningar"), "no recents");
    assert.ok(!prompt.includes("Pjässäkerhet"), "no piece-square facts");
    assert.match(prompt, /Lönsamt slag: finns/, "theme kept as a boolean");
    assert.match(prompt, /Drag spelade: 1/, "history as a count, not moves");
  });

  it("level 2 names threats but never the best move as best", () => {
    const prompt = coach.buildHintPrompt(input(), 2);
    assert.ok(!prompt.includes("Ställning (FEN"), "no FEN line");
    assert.ok(!prompt.includes("Bästa linjen"), "no best line");
    assert.ok(!prompt.includes("Bästa draget"), "no best move detail");
    assert.ok(!prompt.includes("Maia"), "no Maia moves");
    assert.ok(!prompt.includes("e7e5"), "no engine PV LAN");
    assert.ok(!prompt.includes("e5 (bonde e7→e5)"), "no best move with squares");
    assert.match(prompt, /Lönsamma slag/, "threats kept");
    assert.match(prompt, /dxe5/, "the threat itself is named");
  });

  it("level 1 forbids piece, square, and move in the instruction", () => {
    const prompt = coach.buildHintPrompt(input(), 1);
    const instruction = prompt.split("# Spelaren")[0];
    assert.match(instruction, /pjäs/, "pieces are forbidden");
    assert.match(instruction, /ruta/, "squares are forbidden");
    assert.match(instruction, /drag/, "moves are forbidden");
    assert.match(instruction, /ALDRIG/, "a ban, not a suggestion");
  });

  it("keeps the shared prompt conventions and no internal keys", () => {
    for (const level of [1, 2]) {
      const prompt = coach.buildHintPrompt(input(), level);
      assert.ok(!prompt.includes("level 3"), "no internal level label");
      assert.ok(!prompt.includes("classic"), "no internal opponent label");
      assert.match(prompt, /1500/, "rating stated outright");
    }
  });
});

function scriptedProvider(answers) {
  const seen = [];
  return {
    seen,
    name: "scripted",
    async complete(prompt) {
      seen.push(prompt);
      assert.ok(seen.length <= answers.length, "more provider calls than scripted answers");
      return answers[seen.length - 1];
    },
  };
}

function withCoach(provider) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-hint-check-"));
  const logPath = path.join(dir, "coach.jsonl");
  const instance = coach.createCoach({ provider, logPath });
  return { dir, logPath, instance };
}

// REQ: opening_names - the hint prompt names the current opening state,
// never as a tip, and stays byte-identical with the toggle off.
describe("hint opening section", () => {
  it("levels carry the current opening name in its own section", () => {
    for (const level of [1, 2]) {
      const prompt = coach.buildHintPrompt(input({ opening: "C50 · Italian Game" }), level);
      assert.match(prompt, /# Öppning/);
      assert.match(prompt, /Aktuell: C50 · Italian Game/);
    }
  });

  it("names absence without leaking moves or squares", () => {
    for (const level of [1, 2]) {
      const prompt = coach.buildHintPrompt(input({ opening: null }), level);
      assert.match(prompt, /Aktuell: ingen/);
    }
  });

  it("level 1 with an opening still names no piece, square, or move", () => {
    const prompt = coach.buildHintPrompt(input({ opening: "C50 · Italian Game" }), 1);
    assert.ok(!/[a-h][1-8]/.test(prompt), "no square anywhere");
    assert.ok(!prompt.includes("O-O"), "no castling");
    assert.ok(!prompt.includes("Bästa draget"), "no best move detail");
  });

  it("stays byte-identical with the toggle off", () => {
    for (const level of [1, 2]) {
      assert.equal(
        coach.buildHintPrompt(input({ opening: undefined }), level),
        coach.buildHintPrompt(input(), level),
      );
    }
  });
});

describe("hint answer check", () => {
  it("retries a leaking level 1 answer and uses the clean retry", async () => {
    const provider = scriptedProvider(["Titta på springaren på f6.", "Titta på de svaga fälten i centrum."]);
    const { dir, instance } = withCoach(provider);
    try {
      const answer = await instance.hint(input(), 1);
      assert.equal(provider.seen.length, 2, "one retry");
      assert.ok(provider.seen[1].includes("VIKTIGT"), "sharpened retry instruction");
      assert.ok(!provider.seen[1].includes("f6"), "retry names no square");
      assert.equal(answer.text, "Titta på de svaga fälten i centrum.");
      assert.equal(answer.debug.cached, false);
      assert.ok(answer.debug.prompt.includes("VIKTIGT"), "debug shows the used prompt");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("replaces a twice-leaking answer with the fixed fallback, uncached", async () => {
    const provider = scriptedProvider(["Spela Sf6.", "Flytta till e5.", "Spela Sf6.", "Flytta till e5."]);
    const { dir, logPath, instance } = withCoach(provider);
    try {
      const first = await instance.hint(input(), 1);
      assert.ok(!/[a-h][1-8]/.test(first.text), `fallback is clean: ${first.text}`);
      assert.ok(!first.debug.prompt.includes("Sf6"), "rejected text never cached as the answer");
      const second = await instance.hint(input(), 1);
      assert.equal(provider.seen.length, 4, "rejected answers are never cached");
      assert.equal(second.text, first.text, "same fallback");
      const logged = fs
        .readFileSync(logPath, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.ok(logged.every((entry) => entry.kind === "hint"));
      assert.ok(logged.every((entry) => entry.hintLevel === 1));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a level 2 answer naming the best SAN or target square", async () => {
    const provider = scriptedProvider(["Spela e5 direkt.", "Häng kvar i centrum."]);
    const { dir, instance } = withCoach(provider);
    try {
      const answer = await instance.hint(input(), 2);
      assert.equal(provider.seen.length, 2, "best SAN retried");
      assert.equal(answer.text, "Häng kvar i centrum.");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts a level 2 answer naming another square", async () => {
    const provider = scriptedProvider(["Titta på bonden på d6."]);
    const { dir, instance } = withCoach(provider);
    try {
      const answer = await instance.hint(input(), 2);
      assert.equal(provider.seen.length, 1, "no retry");
      assert.equal(answer.text, "Titta på bonden på d6.");
      const cached = await instance.hint(input(), 2);
      assert.equal(cached.debug.cached, true);
      assert.equal(provider.seen.length, 1, "accepted answers are cached");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
