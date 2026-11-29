// REQ: robustness - the client notices when the server stops answering,
// says so plainly, and reconnects without losing the game (the server
// owns the position, so a reload resumes it). Pure logic over injected
// timers: the DOM wiring lives in main.ts.
export interface ReconnectOptions {
  readonly probe: () => Promise<boolean>;
  readonly onDown: () => void;
  readonly onUp: () => void;
  readonly pollMs?: number;
  readonly setTimeout?: typeof setTimeout;
  readonly clearTimeout?: typeof clearTimeout;
}

export interface ReconnectWatch {
  noteFailure(): void;
  noteSuccess(): void;
  isDown(): boolean;
  stop(): void;
}

export function createReconnect(options: ReconnectOptions): ReconnectWatch {
  const pollMs = options.pollMs ?? 5000;
  const set = options.setTimeout ?? setTimeout;
  const clear = options.clearTimeout ?? clearTimeout;
  let down = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const poll = (): void => {
    if (stopped) return;
    timer = undefined;
    void options.probe().then((reachable) => {
      if (stopped) return;
      if (reachable) {
        noteSuccess();
      } else {
        timer = set(() => poll(), pollMs);
      }
    });
  };

  const arm = (): void => {
    if (stopped || timer !== undefined) return;
    timer = set(() => poll(), pollMs);
  };

  function noteFailure(): void {
    if (down || stopped) return;
    down = true;
    options.onDown();
    arm();
  }

  function noteSuccess(): void {
    if (stopped) return;
    if (down) {
      down = false;
      options.onUp();
    }
    if (timer !== undefined) {
      clear(timer);
      timer = undefined;
    }
  }

  function stop(): void {
    stopped = true;
    if (timer !== undefined) {
      clear(timer);
      timer = undefined;
    }
  }

  return {
    noteFailure,
    noteSuccess,
    isDown: () => down,
    stop,
  };
}
