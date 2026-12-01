// REQ: player_profile - win-chance loss shared by the profile precision
// tag and the coach's last-move verdict, so the two always agree.
//
// Model (Lichess, https://lichess.org/page/accuracy and lila
// ui/lib/src/ceval/winningChances.ts): win% = 50 + 50 * (2 / (1 +
// exp(-K * cp)) - 1 with K = 0.00368208. The constant replaced -0.004 in
// lichess-org/lila#11148 ("More accurate winning chance weight").
//
// Lichess winning chances live on the -1..1 scale (lila
// winningChances.ts: rawWinningChances, "1 infinitely winning, -1
// infinitely losing"). The judgements (lila
// modules/tree/src/main/Advice.scala, winningChanceJudgements on the
// win-chance drop) are Inaccuracy >= 0.1, Mistake >= 0.2, Blunder >= 0.3,
// i.e. 5/10/15 percentage points - exactly the bands below (our winPct
// multiplies the same logistic by 50, so the classes coincide).
//
// Mates count as 100 / 0 for the side to move (lila handles mates
// separately in MateAdvice and maps wide mates to cp; we fold mates in
// so every move has one number).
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
