// REQ: player_profile - win-chance loss shared by the profile precision
// tag and the coach's last-move verdict, so the two always agree.
//
// Model (Lichess, https://lichess.org/page/accuracy and lila
// modules/tree/src/main/Advice.scala): win% = 50 + 50 * (2 / (1 +
// exp(-K * cp)) - 1 with K = 0.00368208. The constant replaced -0.004 in
// lichess-org/lila#11148 ("More accurate winning chance weight"); mates
// count as 100 / 0 for the side to move (lila handles mates separately in
// MateAdvice; we fold them in so every move has one number).
//
// Lichess judgements (lila Advice.scala, winningChanceJudgements, on the
// win-chance drop in fractions of 1): Inaccuracy >= 0.1, Mistake >= 0.2,
// Blunder >= 0.3, i.e. 10/20/30 percentage points. We deliberately use
// the more sensitive 5/10/15 points below (mission decision): with cp
// scores, 50 cp is ~4.6 points at equality, 100 cp ~9.1 points and
// 300 cp ~25 points, so our bands sit near the lichess 50/100 cp lines
// but call a blunder earlier.
const WIN_PCT_K = 0.00368208;

const LIMITS = [
  [15, "grovt misstag"],
  [10, "misstag"],
  [5, "onoggrannhet"],
];

// Win chance (0-100) from a White-normalised eval in pawn units. Mate
// scores use +/-2000 (see scoreCp in coach_facts.js and profile.js).
function winPct(cpWhite) {
  if (cpWhite === null || cpWhite === undefined) return null;
  if (cpWhite >= 2000) return 100;
  if (cpWhite <= -2000) return 0;
  return 50 + (50 * (2 / (1 + Math.exp(-WIN_PCT_K * cpWhite)) - 1));
}

// Win chance for the mover: mates are exact, the rest is logistic.
function moverWinPct(cpWhite, mover) {
  const white = winPct(cpWhite);
  if (white === null) return null;
  return mover === "white" ? white : 100 - white;
}

// Eval loss in win-chance points from the mover's perspective: the
// mover's win chance before minus after, never below zero.
function winPctLoss(cpBeforeWhite, mover, cpAfterWhite) {
  const before = moverWinPct(cpBeforeWhite, mover);
  const after = moverWinPct(cpAfterWhite, mover);
  if (before === null || after === null) return null;
  return Math.max(0, before - after);
}

function classifyLoss(lossWp) {
  if (lossWp === null || lossWp === undefined) return null;
  for (const [limit, verdict] of LIMITS) {
    if (lossWp >= limit) return verdict;
  }
  return "bra";
}

module.exports = { WIN_PCT_K, winPct, moverWinPct, winPctLoss, classifyLoss };
