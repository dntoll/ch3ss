// REQ: robustness - at most N requests per session and minute. A fixed
// window per session id: cheap, strict, and easy to reason about. The
// handler answers 429 instead of loading engines for over-budget
// sessions.
function createRateLimiter({ maxPerMinute = 120, windowMs = 60_000, now = () => Date.now() } = {}) {
  const counts = new Map();
  return {
    check(id) {
      if (typeof id !== "string" || id.length === 0) return true;
      const at = now();
      const windowStart = at - (at % windowMs);
      const seen = counts.get(id);
      if (seen === undefined || seen.windowStart !== windowStart) {
        // Forget idle sessions instead of growing forever.
        if (counts.size >= 10000) counts.clear();
        counts.set(id, { windowStart, count: 1 });
        return true;
      }
      if (seen.count >= maxPerMinute) return false;
      seen.count += 1;
      return true;
    },
  };
}

module.exports = { createRateLimiter };
