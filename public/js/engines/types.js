export class EngineCancelledError extends Error {
    constructor(reason) {
        super(`Engine request cancelled: ${reason}`);
        this.name = "EngineCancelledError";
    }
}
