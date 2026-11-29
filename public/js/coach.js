export function coachRequestFor(fen, turn, lastMoveSan, stockfishHint, maiaHint) {
    return { fen, turn, lastMoveSan, stockfishHint, maiaHint };
}
export async function fetchCoachAdvice(request, fetchFn = globalThis.fetch, timeoutMs = 15000) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), timeoutMs);
    try {
        const response = await fetchFn("/api/coach", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(request),
            signal: stop.signal,
        });
        if (!response.ok)
            return null;
        const data = (await response.json());
        return typeof data.text === "string" ? data.text : null;
    }
    catch {
        return null;
    }
    finally {
        clearTimeout(timer);
    }
}
