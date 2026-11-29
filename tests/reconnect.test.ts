// REQ: robustness - the client notices when the server stops answering,
// says so plainly, and reconnects without losing the game (the server
// owns the position, so a reload resumes it). Pure logic: the DOM wiring
// lives in main.ts.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createReconnect } from "../src/reconnect.ts";

function manualTimers() {
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let next = 1;
  return {
    now: () => now,
    setTimeout: ((fn: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    }) as typeof setTimeout,
    clearTimeout: ((id: number) => {
      timers.delete(id as unknown as number);
    }) as typeof clearTimeout,
    advance: async (ms: number): Promise<void> => {
      now += ms;
      const due = [...timers.entries()].filter(([, t]) => t.at <= now);
      for (const [id] of due) timers.delete(id);
      for (const [, t] of due) t.fn();
      await Promise.resolve();
    },
  };
}

describe("reconnect watch", () => {
  it("stays quiet while the server answers", async () => {
    const timers = manualTimers();
    const events: string[] = [];
    const watch = createReconnect({
      probe: async () => true,
      onDown: () => void events.push("down"),
      onUp: () => void events.push("up"),
      pollMs: 1000,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });
    try {
      watch.noteSuccess();
      await timers.advance(5000);
      assert.deepEqual(events, []);
      assert.equal(watch.isDown(), false);
    } finally {
      watch.stop();
    }
  });

  it("reports down after a failure and reloads once the server is back", async () => {
    const timers = manualTimers();
    const events: string[] = [];
    let reachable = false;
    const watch = createReconnect({
      probe: async () => reachable,
      onDown: () => void events.push("down"),
      onUp: () => void events.push("up"),
      pollMs: 1000,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });
    try {
      watch.noteFailure();
      assert.deepEqual(events, ["down"]);
      assert.equal(watch.isDown(), true);
      // Failures do not re-announce while already down.
      watch.noteFailure();
      assert.deepEqual(events, ["down"]);
      // Still down: the probe keeps polling in the background.
      await timers.advance(1000);
      assert.deepEqual(events, ["down"]);
      reachable = true;
      await timers.advance(1000);
      assert.deepEqual(events, ["down", "up"]);
      assert.equal(watch.isDown(), false);
    } finally {
      watch.stop();
    }
  });

  it("recovers without the probe when calls succeed again", () => {
    const timers = manualTimers();
    const events: string[] = [];
    const watch = createReconnect({
      probe: async () => true,
      onDown: () => void events.push("down"),
      onUp: () => void events.push("up"),
      pollMs: 1000,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });
    try {
      watch.noteFailure();
      assert.equal(watch.isDown(), true);
      watch.noteSuccess();
      assert.deepEqual(events, ["down", "up"]);
      assert.equal(watch.isDown(), false);
    } finally {
      watch.stop();
    }
  });
});
