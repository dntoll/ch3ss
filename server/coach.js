// REQ: coach_teacher - server-side teacher prompt, request validation and
// the fake answer. The prompt is real already: only the model call behind
// fakeCoachAnswer is a stub, so wiring a real key later swaps one function.
const FAKE_ANSWER =
  "Bra spelat! Innan nästa drag, titta en extra gång på vilka rutor dina pjäser kontrollerar.";

function isCoachRequest(body) {
  if (typeof body !== "object" || body === null) return false;
  if (typeof body.fen !== "string" || body.fen.length === 0) return false;
  if (body.turn !== "w" && body.turn !== "b") return false;
  for (const key of ["lastMoveSan", "stockfishHint", "maiaHint"]) {
    const value = body[key];
    if (value !== null && value !== undefined && typeof value !== "string") return false;
  }
  return true;
}

function buildCoachPrompt(request) {
  const side = request.turn === "w" ? "White" : "Black";
  const lastMove = request.lastMoveSan ?? "no move played yet";
  const stockfish = request.stockfishHint ?? "no analysis yet";
  const maia = request.maiaHint ?? "no analysis yet";
  return [
    "You are a chess teacher guiding a player who wants to learn chess, not just win.",
    "Answer in Swedish, in 2-3 short sentences, with no engine jargon.",
    "",
    `Position (FEN): ${request.fen}`,
    `Side to move: ${side}`,
    `Last move played: ${lastMove}`,
    `Stockfish analysis: ${stockfish}`,
    `Human-like moves (Maia): ${maia}`,
    "",
    "Explain the single most instructive idea for the next move: what to look",
    "at (control, threats, king safety) and why. Never reveal that you are a",
    "language model.",
  ].join("\n");
}

function fakeCoachAnswer() {
  return FAKE_ANSWER;
}

module.exports = { FAKE_ANSWER, buildCoachPrompt, fakeCoachAnswer, isCoachRequest };
