import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, it, expect } from "vitest";
import { acquirePrecheckLock, LOCK_HELD_ENV } from "../precheck-lock.mjs";

// Long enough for several 10 ms polls.
const SETTLE_MS = 50;

const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const options = (port, extra = {}) => ({ port, env: {}, pollMs: 10, log: () => {}, ...extra });

describe("acquirePrecheckLock", () => {
  it("makes a second caller wait until the first releases", async () => {
    const port = await freePort();
    const messages = [];
    const first = await acquirePrecheckLock(options(port));

    let acquired = false;
    const second = acquirePrecheckLock(options(port, { log: (m) => messages.push(m) })).then(
      (lock) => {
        acquired = true;
        return lock;
      }
    );
    await sleep(SETTLE_MS);
    expect(acquired).toBe(false);
    expect(messages).toHaveLength(1);

    await first.release();
    await (await second).release();
    expect(acquired).toBe(true);
  });

  it("gives up after maxWaitMs and lets the run proceed", async () => {
    const port = await freePort();
    const messages = [];
    const first = await acquirePrecheckLock(options(port));

    const second = await acquirePrecheckLock(
      options(port, { maxWaitMs: 30, log: (m) => messages.push(m) })
    );
    expect(second.held).toBe(false);
    expect(messages.at(-1)).toMatch(/running anyway/);
    await first.release();
  });

  it("does not wait when a parent precheck already holds the lock", async () => {
    const port = await freePort();
    const first = await acquirePrecheckLock(options(port));

    const nested = await acquirePrecheckLock(options(port, { env: { [LOCK_HELD_ENV]: "1" } }));
    expect(nested.held).toBe(false);
    await first.release();
  });
});
