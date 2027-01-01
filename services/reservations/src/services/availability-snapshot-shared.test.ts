import { describe, it, expect } from "vitest";
import { createSnapshotLimiter } from "./availability-snapshot-shared.js";

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every already-scheduled microtask (a limiter call's own `await`) settle first. */
const FLUSH_DELAY_MS = 0;
const flushMicrotasks = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, FLUSH_DELAY_MS));

describe("createSnapshotLimiter", () => {
  it("resolves each call with its own task's result", async () => {
    const limit = createSnapshotLimiter(2);
    const [a, b] = await Promise.all([
      limit(() => Promise.resolve("a")),
      limit(() => Promise.resolve("b")),
    ]);
    expect(a).toBe("a");
    expect(b).toBe("b");
  });

  it("runs at most `max` tasks at once, queuing the rest", async () => {
    const limit = createSnapshotLimiter(2);
    const gateA = deferred<void>();
    const gateB = deferred<void>();
    const gateC = deferred<void>();
    let running = 0;
    let maxRunning = 0;

    const calls = [gateA, gateB, gateC].map((gate, i) =>
      limit(async () => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        await gate.promise;
        running -= 1;
        return i;
      })
    );

    // Give every task a chance to start before any of them is released.
    await flushMicrotasks();
    expect(running).toBe(2);

    gateA.resolve();
    await flushMicrotasks();
    expect(maxRunning).toBe(2);

    gateB.resolve();
    gateC.resolve();
    await Promise.all(calls);
    expect(maxRunning).toBe(2);
  });

  it("hands a finished task's slot straight to the next queued task", async () => {
    const limit = createSnapshotLimiter(1);
    const first = deferred<void>();
    let secondStarted = false;

    const firstCall = limit(() => first.promise);
    const secondCall = limit(() => {
      secondStarted = true;
      return Promise.resolve();
    });

    await flushMicrotasks();
    expect(secondStarted).toBe(false);

    first.resolve();
    await firstCall;
    await secondCall;
    expect(secondStarted).toBe(true);
  });

  it("releases the slot to the next waiter even when the running task throws", async () => {
    const limit = createSnapshotLimiter(1);
    const first = deferred<void>();
    let secondStarted = false;

    const firstCall = limit(async () => {
      await first.promise;
      throw new Error("boom");
    });
    const secondCall = limit(() => {
      secondStarted = true;
      return Promise.resolve("done");
    });

    first.resolve();
    await expect(firstCall).rejects.toThrow("boom");
    await expect(secondCall).resolves.toBe("done");
    expect(secondStarted).toBe(true);
  });
});
