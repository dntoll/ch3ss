// REQ: maia_engine - move probabilities from Maia logits. Mirrors the
// official sampling (maia3/uci.py sample_from_logits: temperature 0 is
// argmax, otherwise softmax over temperature-scaled legal logits followed
// by multinomial sampling) with an injectable RNG for tests.
export function clampElo(elo: number): number {
  return Math.min(5000, Math.max(0, Math.round(elo)));
}

export function softmaxMasked(logits: Float32Array, legalMask: readonly number[]): Float32Array {
  const probs = new Float32Array(logits.length);
  if (legalMask.length === 0) return probs;
  let max = -Infinity;
  for (const index of legalMask) {
    if (logits[index] > max) max = logits[index];
  }
  let total = 0;
  for (const index of legalMask) {
    const value = Math.exp(logits[index] - max);
    probs[index] = value;
    total += value;
  }
  if (total > 0) {
    for (const index of legalMask) probs[index] /= total;
  }
  return probs;
}

export function argmaxMasked(logits: Float32Array, legalMask: readonly number[]): number {
  let best = legalMask[0];
  for (const index of legalMask) {
    if (logits[index] > logits[best]) best = index;
  }
  return best;
}

export interface TopMove {
  readonly index: number;
  readonly prob: number;
}

export function topMoves(
  logits: Float32Array,
  legalMask: readonly number[],
  count: number,
): TopMove[] {
  const probs = softmaxMasked(logits, legalMask);
  return [...legalMask]
    .sort((a, b) => probs[b] - probs[a])
    .slice(0, Math.max(0, count))
    .map((index) => ({ index, prob: probs[index] }));
}

export function sampleFromProbs(probs: Float32Array, random: () => number): number {
  let roll = random();
  if (!(roll >= 0 && roll < 1)) roll = 0;
  let cumulative = 0;
  for (let i = 0; i < probs.length; i++) {
    cumulative += probs[i];
    if (roll < cumulative) return i;
  }
  for (let i = probs.length - 1; i >= 0; i--) {
    if (probs[i] > 0) return i;
  }
  return 0;
}

export function sampleFromLogits(
  logits: Float32Array,
  legalMask: readonly number[],
  temperature: number,
  random: () => number,
): number {
  if (!(temperature > 0)) return argmaxMasked(logits, legalMask);
  const scaled = new Float32Array(logits.length);
  for (const index of legalMask) scaled[index] = logits[index] / temperature;
  return sampleFromProbs(softmaxMasked(scaled, legalMask), random);
}
