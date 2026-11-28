import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  argmaxMasked,
  clampElo,
  sampleFromLogits,
  sampleFromProbs,
  softmaxMasked,
  topMoves,
} from "../src/engines/maia_policy.ts";

// REQ: maia_engine
describe("maia move probabilities", () => {
  it("softmax over legal moves sums to one with zero mass on illegal moves", () => {
    const logits = new Float32Array([1, 2, 3, 4]);
    const probs = softmaxMasked(logits, [0, 2]);
    const total = probs[0] + probs[1] + probs[2] + probs[3];
    assert.ok(Math.abs(total - 1) < 1e-6);
    assert.equal(probs[1], 0);
    assert.equal(probs[3], 0);
    assert.ok(probs[2] > probs[0]);
  });

  it("ranks the top-k legal moves in probability order", () => {
    const logits = new Float32Array([0, 3, 1, 2]);
    const top = topMoves(logits, [0, 1, 2, 3], 3);
    assert.deepEqual(top.map((t) => t.index), [1, 3, 2]);
    assert.ok(top[0].prob > top[1].prob && top[1].prob > top[2].prob);
    const capped = topMoves(logits, [0, 1, 2, 3], 2);
    assert.equal(capped.length, 2);
  });

  it("argmax ignores masked-out entries", () => {
    assert.equal(argmaxMasked(new Float32Array([9, 1, 2]), [1, 2]), 2);
  });

  it("temperature zero always picks the argmax", () => {
    const logits = new Float32Array([0.1, 0.7, 0.2]);
    for (const random of [() => 0, () => 0.999, Math.random]) {
      assert.equal(sampleFromLogits(logits, [0, 1, 2], 0, random), 1);
    }
  });

  it("samples proportionally to the given probabilities", () => {
    // Fixed RNG sequence: 0.0 -> index 0, 0.6 -> index 1, 0.95 -> index 2.
    const seq = [0.0, 0.6, 0.95];
    let at = 0;
    const probs = new Float32Array([0.5, 0.3, 0.2]);
    const picks = [0, 1, 2].map(() => sampleFromProbs(probs, () => seq[at++ % seq.length]));
    assert.deepEqual(picks, [0, 1, 2]);
  });

  it("clamps ratings to the official 0-5000 range", () => {
    assert.equal(clampElo(-100), 0);
    assert.equal(clampElo(600), 600);
    assert.equal(clampElo(2600), 2600);
    assert.equal(clampElo(9999), 5000);
  });
});
