// REQ: player_profile - one test per skill with constructed FENs, both
// success and failure: hanging a piece, ignoring a threat, missing and
// taking a winning capture, missing and finding mate in 1, plus a
// black-to-move perspective test. Engine scores are stubbed (mover
// perspective, UCI); the analysis module is only read, never changed.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { tagMove } = require("../server/profile.js");

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
// White bishop on c4, black pawn on e5: Bxf7+ hangs the bishop.
const HANG = "rnbqkbnr/pppp1ppp/8/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 0 1";
const HANG_AFTER = "rnbqkbnr/pppp1ppp/5B2/4p3/4P3/8/PPPP1PPP/RNBQK1NR b KQkq - 0 1";
// After 1.e4 d5: black threatens dxe4. a3 ignores it, e5 parries it.
const HOT = "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2";
const HOT_IGNORED = "rnbqkbnr/ppp1pppp/8/3p4/4P3/P7/PPPP1PPP/RNBQKBNR b KQkq - 0 2";
const HOT_PARRIED = "rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2";
// Black queen off the board: d5 is truly hanging, exd5 wins a pawn.
const WIN = "rnb1kbnr/ppp1pppp/8/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 1";
const WIN_TAKEN = "rnb1kbnr/ppp1pppp/8/3P4/3P4/8/PPP2PPP/RNBQKBNR b KQkq - 0 1";
const WIN_MISSED = "rnb1kbnr/ppp1pppp/8/3p4/3PP3/P7/PPP2PPP/RNBQKBNR b KQkq - 0 1";
// Back-rank mate in 1 for White; Kh1 misses it.
const MATE = "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1";
const MATE_DONE = "4R1k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1";
const MATE_MISSED = "6k1/5ppp/8/8/8/8/5PPP/4R2K b - - 0 1";
// Back-rank mate in 1 for Black; Rf8 misses it.
const BMATE = "4r1k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1";
const BMATE_DONE = "6k1/5ppp/8/8/8/8/5PPP/4r1K1 w - - 0 1";
const BMATE_MISSED = "5rk1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1";

function score(cp) {
  return { cp, mate: null };
}

// REQ: player_profile - A1 positions: Scotch even exchange, queen takes a
// defended pawn, an exchange answering a threat, and a move giving mate.
// B positions: Kxh7 takes a bishop while Rxd8 already threatened it, and
// d2-d3 removes the only defender so dxc3 wins more than before.
const SCOTCH = "r1bqkbnr/pppp1ppp/2n5/8/3NP3/8/PPP2PPP/RNBQKB1R b KQkq - 0 4";
const SCOTCH_AFTER = "r1bqkbnr/pppp1ppp/8/8/3nP3/8/PPP2PPP/RNBQKB1R w KQkq - 0 4";
const QH5 = "rnbqkbnr/pppppp1p/6p1/7p/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1";
const QH5_AFTER = "rnbqkbnr/pppppp1p/6p1/7Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 0 1";
const NEX = "r1bqkbnr/ppp1pppp/2n5/3p4/4PN2/8/PPPP1PPP/RNBQKB1R w KQkq - 0 1";
const NEX_AFTER = "r1bqkbnr/ppp1pppp/2n5/3N4/4P3/8/PPPP1PPP/RNBQKB1R b KQkq - 0 1";
const G4 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2";
const G4_AFTER = "rnbqkbnr/pppp1ppp/8/4p3/4P1P1/5P2/PPPPP2P/RNBQKBNR b KQkq g3 0 2";

describe("player_profile skill tags", () => {
  it("pjassakerhet fails when the move hangs a piece and succeeds on e4", async () => {
    const bad = await tagMove({
      fenBefore: HANG,
      fenAfter: HANG_AFTER,
      from: "c4",
      to: "f7",
      stockfishBefore: { score: score(20), best: { from: "g1", to: "f3" } },
      stockfishAfter: { score: score(20) },
    });
    assert.equal(bad.tags.pjassakerhet.occasion, true);
    assert.equal(bad.tags.pjassakerhet.success, false);
    assert.deepEqual(bad.tags.pjassakerhet.details.becameHanging, ["f7"]);
    assert.equal(bad.tags.pjassakerhet.fen, HANG);
    assert.equal(bad.tags.pjassakerhet.played, "Lxf7+ (l\u00f6pare c4 sl\u00e5r bonde f7)");
    assert.equal(bad.tags.pjassakerhet.best, "Sf3 (springare g1\u2192f3)");

    const good = await tagMove({
      fenBefore: START,
      fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
      from: "e2",
      to: "e4",
      stockfishBefore: { score: score(20), best: { from: "e2", to: "e4" } },
      stockfishAfter: { score: score(15) },
    });
    assert.equal(good.tags.pjassakerhet.occasion, true);
    assert.equal(good.tags.pjassakerhet.success, true);
  });

  it("se_hot fails when a winning capture is ignored and succeeds when parried", async () => {
    const ignored = await tagMove({
      fenBefore: HOT,
      fenAfter: HOT_IGNORED,
      from: "a2",
      to: "a3",
      stockfishBefore: { score: score(0), best: { from: "e4", to: "e5" } },
      stockfishAfter: { score: score(100) },
    });
    assert.equal(ignored.tags.se_hot.occasion, true);
    assert.equal(ignored.tags.se_hot.success, false);
    assert.ok(
      ignored.tags.se_hot.details.threatsBefore.some((threat) => threat.san === "dxe4"),
      "dxe4 is the threat before",
    );

    const parried = await tagMove({
      fenBefore: HOT,
      fenAfter: HOT_PARRIED,
      from: "e4",
      to: "e5",
      stockfishBefore: { score: score(0), best: { from: "e4", to: "e5" } },
      stockfishAfter: { score: score(-50) },
    });
    assert.equal(parried.tags.se_hot.occasion, true);
    assert.equal(parried.tags.se_hot.success, true);
  });

  it("se_materialvinst succeeds when the hanging pawn is taken, fails when missed", async () => {
    const taken = await tagMove({
      fenBefore: WIN,
      fenAfter: WIN_TAKEN,
      from: "e4",
      to: "d5",
      stockfishBefore: { score: score(80), best: { from: "e4", to: "d5" } },
      stockfishAfter: { score: score(-100) },
    });
    assert.equal(taken.tags.se_materialvinst.occasion, true);
    assert.equal(taken.tags.se_materialvinst.success, true);
    assert.ok(taken.tags.se_materialvinst.details.gainedSee >= 1);

    const missed = await tagMove({
      fenBefore: WIN,
      fenAfter: WIN_MISSED,
      from: "a2",
      to: "a3",
      stockfishBefore: { score: score(80), best: { from: "e4", to: "d5" } },
      stockfishAfter: { score: score(100) },
    });
    assert.equal(missed.tags.se_materialvinst.occasion, true);
    assert.equal(missed.tags.se_materialvinst.success, false);
  });

  it("se_matt succeeds on mate in 1 and fails on another move", async () => {
    const mated = await tagMove({
      fenBefore: MATE,
      fenAfter: MATE_DONE,
      from: "e1",
      to: "e8",
      stockfishBefore: { score: { cp: 2000, mate: 1 }, best: { from: "e1", to: "e8" } },
      stockfishAfter: { score: { cp: 0, mate: -1 } },
    });
    assert.equal(mated.tags.se_matt.occasion, true);
    assert.equal(mated.tags.se_matt.success, true);
    assert.equal(mated.lossCp, 0);

    const missed = await tagMove({
      fenBefore: MATE,
      fenAfter: MATE_MISSED,
      from: "g1",
      to: "h1",
      stockfishBefore: { score: { cp: 2000, mate: 1 }, best: { from: "e1", to: "e8" } },
      stockfishAfter: { score: score(-300) },
    });
    assert.equal(missed.tags.se_matt.occasion, true);
    assert.equal(missed.tags.se_matt.success, false);
    assert.ok(missed.lossCp > 30);
  });

  it("computes the eval loss from the mover's perspective when Black moves", async () => {
    const mated = await tagMove({
      fenBefore: BMATE,
      fenAfter: BMATE_DONE,
      from: "e8",
      to: "e1",
      stockfishBefore: { score: score(100), best: { from: "e8", to: "e1" } },
      stockfishAfter: { score: { cp: 0, mate: -1 } },
    });
    assert.equal(mated.lossCp, 0);
    assert.equal(mated.tags.precision.success, true);
    assert.equal(mated.tags.se_matt.success, true);

    const missed = await tagMove({
      fenBefore: BMATE,
      fenAfter: BMATE_MISSED,
      from: "e8",
      to: "f8",
      stockfishBefore: { score: score(100), best: { from: "e8", to: "e1" } },
      stockfishAfter: { score: score(50) },
    });
    assert.equal(missed.lossCp, 150);
    assert.equal(missed.tags.precision.success, false);
    assert.equal(missed.tags.se_matt.success, false);
  });

  it("pjassakerhet succeeds on an even exchange: hanging alone never fails", async () => {
    const even = await tagMove({
      fenBefore: SCOTCH,
      fenAfter: SCOTCH_AFTER,
      from: "c6",
      to: "d4",
      stockfishBefore: { score: score(0), best: { from: "c6", to: "d4" } },
      stockfishAfter: { score: score(0) },
    });
    assert.equal(even.tags.pjassakerhet.occasion, true);
    assert.equal(even.tags.pjassakerhet.success, true);
    assert.deepEqual(even.tags.pjassakerhet.details.becameHanging, ["d4"]);
    assert.deepEqual(even.tags.pjassakerhet.details.newCaptures, ["Qxd4"]);
    assert.equal(even.tags.pjassakerhet.details.gained, 3);
    assert.equal(even.tags.pjassakerhet.details.bestNew, 3);
  });

  it("pjassakerhet fails when the queen takes a defended pawn", async () => {
    const greedy = await tagMove({
      fenBefore: QH5,
      fenAfter: QH5_AFTER,
      from: "d1",
      to: "h5",
      stockfishBefore: { score: score(0), best: { from: "d1", to: "h5" } },
      stockfishAfter: { score: score(0) },
    });
    assert.equal(greedy.tags.pjassakerhet.occasion, true);
    assert.equal(greedy.tags.pjassakerhet.success, false);
    assert.deepEqual(greedy.tags.pjassakerhet.details.becameHanging, ["h5"]);
    assert.equal(greedy.tags.pjassakerhet.details.gained, 1);
    assert.equal(greedy.tags.pjassakerhet.details.bestNew, 9);
  });

  it("pjassakerhet fails on a move that gives mate in 1", async () => {
    const blunder = await tagMove({
      fenBefore: G4,
      fenAfter: G4_AFTER,
      from: "g2",
      to: "g4",
      stockfishBefore: { score: score(0), best: { from: "g2", to: "g4" } },
      stockfishAfter: { score: score(0) },
    });
    assert.equal(blunder.tags.pjassakerhet.success, false);
    assert.deepEqual(blunder.tags.pjassakerhet.details.newMates, ["Qh4#"]);
    assert.equal(blunder.tags.pjassakerhet.played, "g4 (bonde g2\u2192g4)");
  });

  it("pjassakerhet succeeds when the reply already threatened the same square", async () => {
    const take = await tagMove({
      fenBefore: "r1bqr1k1/p1p2ppB/2p2n2/8/1b6/1PN1Q3/PBP2PPP/2KR2NR b - - 0 1",
      fenAfter: "r1bqr3/p1p2ppk/2p2n2/8/1b6/1PN1Q3/PBP2PPP/2KR2NR w - - 0 1",
      from: "g8",
      to: "h7",
      stockfishBefore: { score: score(0), best: { from: "g8", to: "h7" } },
      stockfishAfter: { score: score(0) },
    });
    assert.equal(take.tags.pjassakerhet.occasion, true);
    assert.equal(take.tags.pjassakerhet.success, true);
    assert.equal(take.tags.pjassakerhet.details.gained, 3);
    assert.equal(take.tags.pjassakerhet.details.bestNew, 0);
    assert.deepEqual(take.tags.pjassakerhet.details.counted, []);
    assert.equal(take.tags.se_hot.occasion, true);
  });

  it("pjassakerhet fails when the move raises the win of an existing threat", async () => {
    const removed = await tagMove({
      fenBefore: "rn1qkbnr/pppppppp/8/8/3p4/2N5/P1PPPPPP/R1BQKBNR w KQkq - 0 1",
      fenAfter: "rn1qkbnr/pppppppp/8/8/3p4/2NP4/P1P1PPPP/R1BQKBNR b KQkq - 0 1",
      from: "d2",
      to: "d3",
      stockfishBefore: { score: score(0), best: { from: "d2", to: "d3" } },
      stockfishAfter: { score: score(0) },
    });
    assert.equal(removed.tags.pjassakerhet.occasion, true);
    assert.equal(removed.tags.pjassakerhet.success, false);
    assert.equal(removed.tags.pjassakerhet.details.gained, 0);
    assert.equal(removed.tags.pjassakerhet.details.bestNew, 3);
    assert.ok(
      removed.tags.pjassakerhet.details.counted.some((capture) => capture.san === "dxc3"),
      "dxc3 counts because its win grew from 2 to 3",
    );
  });

  it("se_hot succeeds on an exchange answering the threat", async () => {
    const answered = await tagMove({
      fenBefore: NEX,
      fenAfter: NEX_AFTER,
      from: "f4",
      to: "d5",
      stockfishBefore: { score: score(0), best: { from: "f4", to: "d5" } },
      stockfishAfter: { score: score(0) },
    });
    assert.equal(answered.tags.se_hot.occasion, true);
    assert.equal(answered.tags.se_hot.success, true);
    assert.ok(
      answered.tags.se_hot.details.threatsBefore.some((threat) => threat.san === "dxe4"),
      "dxe4 is the threat before",
    );
  });

  it("precision succeeds under 5 win-chance points lost, like the coach classes", async () => {
    const fine = await tagMove({
      fenBefore: START,
      fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
      from: "e2",
      to: "e4",
      stockfishBefore: { score: score(20), best: { from: "e2", to: "e4" } },
      stockfishAfter: { score: score(10) },
    });
    assert.equal(fine.lossCp, 30);
    assert.ok(fine.lossWp < 5, `small win-chance loss, got ${fine.lossWp}`);
    assert.equal(fine.tags.precision.success, true);
    assert.equal(fine.tags.precision.details.verdict, "bra");
    assert.equal(fine.tags.precision.details.lossCp, 30);
  });

  it("precision forgives a missed mate when +9 remains, at most an inaccuracy", async () => {
    const missed = await tagMove({
      fenBefore: MATE,
      fenAfter: MATE_MISSED,
      from: "g1",
      to: "h1",
      stockfishBefore: { score: { cp: 2000, mate: 1 }, best: { from: "e1", to: "e8" } },
      stockfishAfter: { score: score(-900) },
    });
    assert.ok(missed.lossWp < 5, `missed mate at +9 costs little, got ${missed.lossWp}`);
    assert.equal(missed.tags.precision.success, true);
    assert.ok(
      ["bra", "onoggrannhet"].includes(missed.tags.precision.details.verdict),
      `at most an inaccuracy, got ${missed.tags.precision.details.verdict}`,
    );
  });

  it("precision calls a dropped rook in an even position a blunder", async () => {
    const dropped = await tagMove({
      fenBefore: START,
      fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
      from: "e2",
      to: "e4",
      stockfishBefore: { score: score(0), best: { from: "e2", to: "e4" } },
      stockfishAfter: { score: score(500) },
    });
    assert.ok(dropped.lossWp >= 15, `dropped rook costs a lot, got ${dropped.lossWp}`);
    assert.equal(dropped.tags.precision.success, false);
    assert.equal(dropped.tags.precision.details.verdict, "grovt misstag");
  });

  it("precision measures from Black's perspective when Black moves", async () => {
    const dropped = await tagMove({
      fenBefore: BMATE,
      fenAfter: BMATE_MISSED,
      from: "e8",
      to: "f8",
      stockfishBefore: { score: score(0), best: { from: "e8", to: "e1" } },
      stockfishAfter: { score: score(500) },
    });
    assert.ok(dropped.lossWp >= 15, `dropped rook costs a lot, got ${dropped.lossWp}`);
    assert.equal(dropped.tags.precision.success, false);
    assert.equal(dropped.tags.precision.details.verdict, "grovt misstag");
  });
});
