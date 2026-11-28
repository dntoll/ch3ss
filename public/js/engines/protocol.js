export function isEngineWorkerResponse(value) {
    if (typeof value !== "object" || value === null)
        return false;
    const candidate = value;
    if (typeof candidate.id !== "number")
        return false;
    if (candidate.ok === true)
        return "result" in candidate;
    if (candidate.ok === false)
        return typeof candidate.error === "string";
    return false;
}
