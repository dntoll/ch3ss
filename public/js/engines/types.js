export class EngineCancelledError extends Error {
    constructor(reason) {
        super(`Engine request cancelled: ${reason}`);
        this.name = "EngineCancelledError";
    }
}
/** Awaiting an engine answer took longer than the configured timeout. */
export class EngineTimeoutError extends Error {
    constructor(what, timeoutMs) {
        super(`Engine ${what} timed out after ${timeoutMs}ms`);
        this.name = "EngineTimeoutError";
    }
}
