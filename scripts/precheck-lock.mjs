/**
 * One precheck at a time per machine (#14184): several worktrees running every
 * lane at once pushed a 16 GB Mac into swap. The lock is a listening localhost
 * port, so the OS releases it when the holder exits or is killed.
 */

import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

/** Set by the holder so a precheck started by one of its own lanes never waits. */
export const LOCK_HELD_ENV = "MBE_PRECHECK_LOCK_HELD";

const LOCK_PORT = 47613;
const POLL_MS = 2_000;
const MAX_WAIT_MS = 15 * 60_000;

const unheld = { held: false, release: async () => {} };

const tryListen = (port) =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server.unref()));
  });

/** Waits for the lock. Fails open: after `maxWaitMs`, or if it cannot listen, the run proceeds. */
export async function acquirePrecheckLock({
  port = LOCK_PORT,
  env = process.env,
  pollMs = POLL_MS,
  maxWaitMs = MAX_WAIT_MS,
  log = (message) => process.stdout.write(`${message}\n`),
} = {}) {
  if (env[LOCK_HELD_ENV]) return unheld;

  const deadline = Date.now() + maxWaitMs;
  let announced = false;
  for (;;) {
    try {
      const server = await tryListen(port);
      return { held: true, release: () => new Promise((resolve) => server.close(resolve)) };
    } catch (err) {
      if (err.code !== "EADDRINUSE") {
        log(`[precheck] lock unavailable (${err.message}); running anyway.`);
        return unheld;
      }
    }
    if (Date.now() >= deadline) {
      log("[precheck] still locked after the maximum wait; running anyway.");
      return unheld;
    }
    if (!announced) log("[precheck] another precheck is running on this machine; waiting.");
    announced = true;
    await sleep(pollMs);
  }
}
