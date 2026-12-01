// REQ: player_profile - `npm run profile:rebuild`: rebuild the player
// profile deterministically from the analysed clean moves. Re-tags every
// scored move with the current definitions (no engine calls, so the same
// stored answers give the same bytes twice) and writes data/profile.json.
const fs = require("node:fs");
const path = require("node:path");

const { createProfiler, PLAYER_ID } = require("./profile.js");

function defaultDbPath() {
  if (process.env.PROFILE_DB_PATH) return process.env.PROFILE_DB_PATH;
  return path.join(process.cwd(), "data", "player_profile.db");
}

function defaultOutPath() {
  if (process.env.PROFILE_OUT_PATH) return process.env.PROFILE_OUT_PATH;
  return path.join(process.cwd(), "data", "profile.json");
}

// The rebuild needs no engines: tags come from the stored Stockfish
// answers. A stub backend keeps createProfiler from spawning anything.
const stubEngines = {
  stockfish: {
    async analyse() {
      throw new Error("profile rebuild never calls the engine");
    },
  },
  maia: {
    async analyse() {
      return { probs: [] };
    },
  },
};

async function main() {
  const dbPath = defaultDbPath();
  const outPath = defaultOutPath();
  if (!fs.existsSync(dbPath)) {
    console.log(`no profile database at ${dbPath}; nothing to rebuild`);
    return;
  }
  const profiler = createProfiler({ dbPath, engines: stubEngines });
  try {
    await profiler.retagAll(PLAYER_ID);
    const profile = profiler.getProfile(PLAYER_ID);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(profile, null, 2)}\n`);
    const skillSummary = Object.entries(profile.skills)
      .map(([skill, stats]) => `${skill} ${stats.successes}/${stats.occasions}`)
      .join(", ");
    const rating = profile.ratingEstimate;
    const ratingText =
      rating.rating === null
        ? "ingen rating ännu"
        : `~${rating.rating} ±${rating.uncertainty} (${rating.moves} drag)`;
    console.log(
      `profile rebuilt: ${profile.cleanMoves} clean moves, avg loss ${profile.avgLossCp}, ` +
        `rating ${ratingText} [${rating.method}]; ${skillSummary}`,
    );
  } finally {
    profiler.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

module.exports = { main };
