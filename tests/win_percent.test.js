// REQ: player_profile - the shared win-chance module: Lichess logistic,
// mate clamping, mover perspective, loss floor and class boundaries.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const winPct = require("../server/win_percent.js");

describe("win_percent", () => {
  it("matches the Lichess logistic at known points", () => {
    assert.equal(winPct.winPct(0), 50);
    assert.equal(winPct.winPct(2000), 100);
    assert.equal(winPct.winPct(-2000), 0);
    assert.ok(Math.abs(winPct.winPct(500) - 86.31) < 0.01, `winPct(500), got ${winPct.winPct(500)}`);
    assert.ok(
      Math.abs(winPct.winPct(100) + winPct.winPct(-100) - 100) < 1e-9,
      "symmetric around equality",
    );
  });

  it("flips the perspective for Black and floors the loss at zero", () => {
    assert.equal(winPct.moverWinPct(100, "white") + winPct.moverWinPct(100, "black"), 100);
    assert.ok(Math.abs(winPct.winPctLoss(0, "white", -500) - 36.31) < 0.01);
    assert.ok(Math.abs(winPct.winPctLoss(-100, "black", 50) - 13.69) < 0.02);
    assert.equal(winPct.winPctLoss(0, "white", 100), 0);
    assert.equal(winPct.winPctLoss(null, "white", 100), null);
  });

  it("classifies at the 5/10/15 point boundaries", () => {
    assert.equal(winPct.classifyLoss(0), "bra");
    assert.equal(winPct.classifyLoss(4.99), "bra");
    assert.equal(winPct.classifyLoss(5), "onoggrannhet");
    assert.equal(winPct.classifyLoss(9.99), "onoggrannhet");
    assert.equal(winPct.classifyLoss(10), "misstag");
    assert.equal(winPct.classifyLoss(14.99), "misstag");
    assert.equal(winPct.classifyLoss(15), "grovt misstag");
    assert.equal(winPct.classifyLoss(93.4), "grovt misstag");
    assert.equal(winPct.classifyLoss(null), null);
  });
});
