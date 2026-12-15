/**
 * Cross-process mutual exclusion for tests that mutate TRACKED files to probe
 * a turbo task hash.
 *
 * `scripts/vitest.config.mjs` sets no `fileParallelism`, so vitest runs test
 * files in parallel workers. `turbo-task-inputs.test.mjs` and
 * `app-lint-covers-e2e.test.mjs` both append to a tracked file, read a turbo
 * hash, and restore — and each one's mutation is a hashed input of the other
 * one's task, so an overlap fails an assertion about an invariant that is
 * perfectly intact. The measured hash moves are in
 * `scripts/__tests__/turbo-probe-lock.test.mjs`.
 *
 * Why a lock file and not `fileParallelism: false`: the scripts suite is the
 * dominant task in CI's `Test (Node 22, rest)` leg, and serializing all of it
 * to fence two files would cost far more than the overlap does. Workers are
 * separate processes, so an in-process mutex cannot see across them.
 *
 * The lock lives in the OS temp directory, never in the repository: an
 * untracked-but-unignored file inside the tree is itself hashed by
 * `scripts/turbo.json`'s explicit `apps/**`-style globs (#4644), so a lock
 * file in-tree would reproduce the bug it exists to fix.
 */

import { createHash } from "node:crypto";
import { closeSync, openSync, rmSync, statSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CHECKOUT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * The lock every turbo-hash probe in THIS checkout shares.
 *
 * Keyed by the checkout root, not machine-global: worktree agents run their
 * own `@mbe/scripts` suite concurrently with the main checkout's, and each one
 * mutates only its own files, so a shared path would make them serialize
 * against each other for nothing — and a worker killed in one checkout could
 * stall probes in another until the stale window elapsed.
 */
export const TURBO_PROBE_LOCK_PATH = join(
  tmpdir(),
  `mbe-turbo-probe-${createHash("sha256").update(CHECKOUT_ROOT).digest("hex").slice(0, 12)}.lock`
);

/**
 * How long to wait for another holder before failing.
 *
 * A turbo-hash probe holds the lock for one `turbo --dry-run=json` pair
 * (~150ms measured, seconds on a cold runner). The eslint-fixture writers in
 * `typescript-lint-rules.test.mjs` and `react-lint-rules.test.mjs` hold it far
 * longer — 2922ms and 3606ms measured 2026-12-15 — because they keep it for the
 * whole window their fixture is on disk, eslint runs included. That ~3.6s is
 * the figure this deadline has to clear, not the 150ms: a waiter's budget
 * starts at its own arrival, so the two writers can extend any single wait by
 * at most their own holds. Vitest's own `testTimeout` for this suite is 60s,
 * so a wait longer than that would surface as a timeout with no explanation
 * instead of the error below.
 */
const DEFAULT_TIMEOUT_MS = 45_000;

/**
 * When a lock file counts as abandoned rather than held.
 *
 * A worker killed mid-probe (vitest timeout, CI cancellation) leaves its lock
 * behind. Without reclaim, every later probe in that checkout fails. The
 * window is well above a legitimate hold so a slow holder is never robbed.
 */
const DEFAULT_STALE_MS = 120_000;

/** Block the calling thread without async, so synchronous probes can use it. */
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Remove `lockPath` if it was created more than `staleMs` ago.
 *
 * `throwIfNoEntry: false` and `force: true` carry the two benign races without
 * a catch that would also swallow a real error: the holder can release, or
 * another waiter can reclaim, between the stat and the removal.
 */
function reclaimIfStale(lockPath, staleMs) {
  const held = statSync(lockPath, { throwIfNoEntry: false });
  if (!held || Date.now() - held.mtimeMs < staleMs) return;
  rmSync(lockPath, { force: true });
}

/**
 * Run `fn` while holding the probe lock, and release it however `fn` ends.
 *
 * Fails loudly rather than running unguarded: a probe that proceeded without
 * the lock would reintroduce exactly the flake this prevents, and a silent
 * fallback would make that invisible.
 *
 * @template T
 * @param {() => T} fn the critical section
 * @param {{ lockPath?: string, timeoutMs?: number, staleMs?: number }} [options]
 * @returns {T} whatever `fn` returned
 */
export function withTurboProbeLock(fn, options = {}) {
  const {
    lockPath = TURBO_PROBE_LOCK_PATH,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    staleMs = DEFAULT_STALE_MS,
  } = options;

  const deadline = Date.now() + timeoutMs;
  let fd;
  for (;;) {
    try {
      // "wx" is the atomic primitive here: it fails if the path exists, so
      // exactly one of N racing processes creates the file.
      fd = openSync(lockPath, "wx");
      break;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      reclaimIfStale(lockPath, staleMs);
      if (Date.now() >= deadline) {
        throw new Error(
          `turbo probe lock: ${lockPath} still held after ${timeoutMs}ms. ` +
            `Another turbo-hash probe is mutating the working tree, or a dead ` +
            `worker left the lock behind (reclaimed after ${staleMs}ms).`,
          { cause: error }
        );
      }
      sleep(25);
    }
  }

  try {
    // Diagnostic only; reclaim is driven by mtime, not by this payload.
    writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
    closeSync(fd);
    fd = undefined;
    return fn();
  } finally {
    if (fd !== undefined) closeSync(fd);
    // `force` so a lock already reclaimed by a waiter that judged this holder
    // stale does not throw from `finally` and mask whatever `fn` threw.
    rmSync(lockPath, { force: true });
  }
}
