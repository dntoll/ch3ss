// REQ: coach_feedback - the client half of the teacher: it only asks for
// feedback on a session. The prompt is built entirely on the server from
// session data, so no client text ever reaches the model. Every failure
// answers null: the UI keeps the previous feedback instead of hanging.
export interface CoachDebug {
  readonly prompt: string;
  readonly answer: string;
  readonly provider: string;
  readonly cached: boolean;
}

// REQ: coach_feedback - fake answers are visibly marked in the UI.
export function coachRowText(advice: string | null, isDemo: boolean): string | null {
  if (advice === null) return null;
  return isDemo ? `${advice} (demo – no AI key)` : advice;
}

export interface CoachAnswer {
  readonly text: string;
  readonly fake: boolean;
  readonly debug: CoachDebug | null;
}

export async function fetchSessionFeedback(
  fetchFn: typeof fetch,
  sessionId: string,
  base = "",
  timeoutMs = 60000,
): Promise<CoachAnswer | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    const response = await fetchFn(`${base}/api/sessions/${sessionId}/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: stop.signal,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      text?: unknown;
      fake?: unknown;
      debug?: unknown;
    };
    if (typeof data.text !== "string") return null;
    const debug = data.debug as Partial<CoachDebug> | null | undefined;
    return {
      text: data.text,
      fake: data.fake === true,
      debug:
        debug !== null &&
        debug !== undefined &&
        typeof debug.prompt === "string" &&
        typeof debug.answer === "string"
          ? {
              prompt: debug.prompt,
              answer: debug.answer,
              provider: typeof debug.provider === "string" ? debug.provider : "unknown",
              cached: debug.cached === true,
            }
          : null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
