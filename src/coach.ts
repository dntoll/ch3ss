// REQ: coach_teacher - the client half of the teacher: a slim facts pick
// posted to /api/coach. The server owns the prompt and the model key, so
// the client sends only rendered hint strings plus the position, never the
// full analysis structures. Every failure answers null: the UI shows the
// row without advice instead of hanging or erroring.
export interface CoachRequest {
  readonly fen: string;
  readonly turn: "w" | "b";
  readonly lastMoveSan: string | null;
  readonly stockfishHint: string | null;
  readonly maiaHint: string | null;
}

export interface CoachResponse {
  readonly text: string;
}

export function coachRequestFor(
  fen: string,
  turn: "w" | "b",
  lastMoveSan: string | null,
  stockfishHint: string | null,
  maiaHint: string | null,
): CoachRequest {
  return { fen, turn, lastMoveSan, stockfishHint, maiaHint };
}

export async function fetchCoachAdvice(
  request: CoachRequest,
  fetchFn: typeof fetch = globalThis.fetch,
  timeoutMs = 15000,
): Promise<string | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    const response = await fetchFn("/api/coach", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal: stop.signal,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as Partial<CoachResponse>;
    return typeof data.text === "string" ? data.text : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
