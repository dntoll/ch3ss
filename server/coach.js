// REQ: coach_teacher - the server-side teacher. The prompt is built here
// from session data only: full move history, engine analysis for the
// current and recent positions (Stockfish score plus best line, Maia move
// probabilities), and the player's level, color, and opponent. The client
// never contributes prompt text. Answers come from the provider interface
// (flagged fake until a key exists), are cached per position + history +
// level, and every request and answer is logged to file (never the key).
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createProvider } = require("./llm.js");

function defaultLogPath() {
  return process.env.COACH_LOG_PATH ?? path.join(process.cwd(), "logs", "coach.jsonl");
}

function historyText(history) {
  if (history.length === 0) return "no moves played yet";
  const numbered = [];
  for (let i = 0; i < history.length; i += 2) {
    const moveNo = Math.floor(i / 2) + 1;
    const white = history[i];
    const black = history[i + 1];
    numbered.push(black === undefined ? `${moveNo}. ${white}` : `${moveNo}. ${white} ${black}`);
  }
  return numbered.join(" ");
}

// Plain words for a Stockfish score from the side-to-move perspective.
function evaluationText(score, side) {
  if (score === null || score === undefined) return "no evaluation";
  if (score.mate !== null && score.mate !== undefined) {
    return score.mate > 0
      ? `mate in ${score.mate} for ${side}`
      : `mate in ${-score.mate} against ${side}`;
  }
  const pawns = (score.cp / 100).toFixed(2);
  const ahead = score.cp >= 0 ? side : side === "White" ? "Black" : "White";
  const behind = score.cp >= 0 ? (side === "White" ? "Black" : "White") : side;
  const abs = Math.abs(score.cp);
  const words =
    abs < 30 ? "level" : abs < 100 ? `a slight edge for ${ahead}` : abs < 300 ? `a clear advantage for ${ahead}` : `a decisive advantage for ${ahead}`;
  return `${score.cp >= 0 ? "+" : ""}${pawns} (${words}; ${behind} to move)`;
}

function maiaText(probs, rating) {
  if (!probs || probs.length === 0) return "no human-move data";
  return probs
    .slice(0, 3)
    .map((m) => `${m.move} (${Math.round(m.probability * 100)}%)`)
    .join(", ");
}

function recentText(recents) {
  if (recents.length === 0) return "none yet";
  return recents
    .map((recent) => {
      const score = recent.analysis?.stockfish?.score;
      const top = recent.analysis?.maia?.probs?.[0];
      const parts = [`after ${recent.san ?? "start"}`];
      parts.push(`Stockfish: ${evaluationText(score ?? null, "the mover")}`);
      if (top) parts.push(`Maia: ${top.move} (${Math.round(top.probability * 100)}%)`);
      return `- ${parts.join("; ")}`;
    })
    .join("\n");
}

// REQ: coach_teacher - the full prompt. History, current position with its
// engine analysis, recent positions with theirs, and the player's level
// and color: everything the model needs, nothing the client wrote.
function buildCoachPrompt(input) {
  const side = input.turn === "w" ? "White" : "Black";
  const human = input.humanColor === "white" ? "White" : "Black";
  const lines = [
    "You are a chess teacher guiding a player who wants to learn chess, not just win.",
    "Answer in Swedish, in 2-3 short sentences, with no engine jargon.",
    "",
    `Position (FEN): ${input.fen}`,
    `Side to move: ${side}`,
    `You play ${human} at level ${input.level} against ${input.opponent}.`,
    `Moves played: ${historyText(input.history)}`,
    `Current Stockfish evaluation: ${evaluationText(input.stockfish?.score ?? null, side)}.`,
  ];
  const bestLine = input.stockfish?.lines?.[0]?.pv;
  if (bestLine && bestLine.length > 0) {
    const bestSan = input.bestSan ?? input.stockfish?.best
      ? `${input.stockfish.best.from}${input.stockfish.best.to}`
      : null;
    lines.push(`Best line: ${bestLine.join(" ")}${bestSan ? ` (best move ${bestSan})` : ""}.`);
  }
  lines.push(
    `Human-like moves at rating ${input.maiaRating} (Maia): ${maiaText(input.maia?.probs, input.maiaRating)}.`,
    "",
    "Recent positions:",
    recentText(input.recents),
    "",
    "Explain the single most instructive idea for the next move: what to look",
    "at (control, threats, king safety) and why. Never reveal that you are a",
    "language model.",
  );
  return lines.join("\n");
}

function cacheKeyOf(input, providerName) {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        fen: input.fen,
        history: input.history,
        level: input.level,
        maiaRating: input.maiaRating,
        humanColor: input.humanColor,
        opponent: input.opponent,
        score: input.stockfish?.score,
        provider: providerName,
      }),
    )
    .digest("hex");
}

async function appendLog(logPath, entry) {
  await fs.promises.mkdir(path.dirname(logPath), { recursive: true });
  await fs.promises.appendFile(logPath, `${JSON.stringify(entry)}\n`, "utf8");
}

function createCoach({ provider = null, logPath = null } = {}) {
  const resolvedProvider = provider ?? createProvider();
  const cache = new Map();
  const resolvedLogPath = () => logPath ?? defaultLogPath();

  async function advise(input) {
    const started = Date.now();
    const providerName = resolvedProvider.name;
    const key = cacheKeyOf(input, providerName);
    const cached = cache.get(key);
    if (cached !== undefined) {
      const hit = { ...cached, debug: { ...cached.debug, cached: true } };
      await appendLog(resolvedLogPath(), {
        ts: new Date().toISOString(),
        sessionId: input.sessionId,
        fen: input.fen,
        moves: input.history.length,
        aiLevel: input.level,
        humanColor: input.humanColor,
        provider: providerName,
        cached: true,
        latencyMs: Date.now() - started,
        prompt: hit.debug.prompt,
        answer: hit.text,
      });
      return hit;
    }
    const prompt = buildCoachPrompt(input);
    const answer = await resolvedProvider.complete(prompt);
    const result = {
      text: answer,
      fake: providerName === "fake",
      debug: { prompt, answer, provider: providerName, cached: false },
    };
    if (cache.size >= 200) cache.clear();
    cache.set(key, result);
    await appendLog(resolvedLogPath(), {
      ts: new Date().toISOString(),
      sessionId: input.sessionId,
      fen: input.fen,
      moves: input.history.length,
      aiLevel: input.level,
      humanColor: input.humanColor,
      provider: providerName,
      cached: false,
      latencyMs: Date.now() - started,
      prompt,
      answer,
    });
    return result;
  }

  return { advise, buildCoachPrompt };
}

module.exports = { buildCoachPrompt, createCoach, defaultLogPath };
