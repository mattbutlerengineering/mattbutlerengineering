import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { TURBO_PROBE_LOCK_PATH, withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";

/**
 * Mutual exclusion for the two test files that mutate TRACKED files in order
 * to probe a turbo task hash.
 *
 * `scripts/vitest.config.mjs` sets no `fileParallelism`, so vitest runs test
 * files in parallel workers. Two of them mutate the live working tree and then
 * assert a turbo hash:
 *
 *   - `turbo-task-inputs.test.mjs` appends to a tracked file (among others a
 *     baseline PNG under `apps/<app>/e2e/screenshots/`) and A/B/A-compares
 *     `@mbe/scripts#test`'s hash, asserting the restore is byte-identical.
 *   - `app-lint-covers-e2e.test.mjs` appends to `apps/<app>/e2e/<n>.spec.ts`
 *     and asserts `@mbe/<app>#lint`'s hash moves, then returns to `before`.
 *
 * Each one's mutation is an input of the OTHER one's task, measured on
 * fbb8085 with `turbo --dry-run=json`:
 *
 *   - appending to `apps/hospitality/e2e/auth.spec.ts` moves
 *     `@mbe/scripts#test` 21e925fb46f73a8f -> f76e9ae177e9f96e, because
 *     `scripts/turbo.json` hashes `$TURBO_ROOT$/apps/**`;
 *   - appending to `apps/hospitality/e2e/screenshots/admin-1280x720.png` moves
 *     `@mbe/hospitality#lint` 7a880dcf553c2a3e -> 1cabcbfa53d947e4, because
 *     root `tasks.lint.inputs` lists `e2e/**` (#10500 excluded the baselines
 *     from `test`/`test:coverage` only);
 *   - and `app-lint-covers-e2e`'s backup copy, written as
 *     `<spec>.lint-input-probe` INSIDE `apps/<app>/e2e/`, moves
 *     `@mbe/scripts#test` by its mere existence (5534 -> 5535 resolved
 *     inputs) — the #4644 property that explicit `apps/**` globs hash
 *     gitignored-but-present files too.
 *
 * So whichever file reads a hash while the other holds its probe reads a
 * foreign input set and fails an assertion that has nothing to do with the
 * invariant it guards. Both windows are ~150ms, which is why this reds main
 * rarely rather than never, and why re-running the pair does not reproduce it.
 *
 * The fix is mutual exclusion, not weaker assertions: both files still run and
 * still fail on exactly the inputs they failed on before.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const LOCK_MODULE = join(ROOT, "scripts/lib/turbo-probe-lock.mjs");

/** A child that takes `lock`, brackets a 400ms hold with markers, and exits. */
function holderSource({ id, log, lock }) {
  return `
import { appendFileSync } from "node:fs";
import { withTurboProbeLock } from ${JSON.stringify(LOCK_MODULE)};

const hold = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);

withTurboProbeLock(
  () => {
    appendFileSync(${JSON.stringify(log)}, "start-${id}\\n");
    hold();
    appendFileSync(${JSON.stringify(log)}, "end-${id}\\n");
  },
  { lockPath: ${JSON.stringify(lock)}, timeoutMs: 30_000 }
);
`;
}

/** Run `file` as a detached child, resolving with its exit code and stderr. */
function run(file) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [file], { cwd: ROOT });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => done({ code, stderr }));
  });
}

describe("turbo probe lock", () => {
  // These two use their OWN lock path, never the default. The real probes in
  // `turbo-task-inputs.test.mjs` / `app-lint-covers-e2e.test.mjs` run in
  // parallel workers against the default path, so asserting the default path
  // is absent right after release would fail whenever one of them holds it —
  // a new cross-worker flake in the file whose whole purpose is removing one.
  it("runs the critical section and releases the lock", () => {
    const dir = mkdtempSync(join(tmpdir(), "turbo-probe-lock-"));
    const lockPath = join(dir, "lock");
    try {
      expect(withTurboProbeLock(() => "value", { lockPath })).toBe("value");
      expect(existsSync(lockPath)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("releases the lock when the critical section throws", () => {
    const dir = mkdtempSync(join(tmpdir(), "turbo-probe-lock-"));
    const lockPath = join(dir, "lock");
    try {
      expect(() =>
        withTurboProbeLock(
          () => {
            throw new Error("boom");
          },
          { lockPath }
        )
      ).toThrow("boom");
      expect(existsSync(lockPath)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("lives outside the repository, so holding it moves no turbo hash", () => {
    // A lock file inside the tree would reproduce the very bug it fixes:
    // `scripts/turbo.json`'s explicit globs hash untracked-but-unignored files.
    expect(TURBO_PROBE_LOCK_PATH.startsWith(ROOT)).toBe(false);
    expect(TURBO_PROBE_LOCK_PATH.startsWith(tmpdir())).toBe(true);
  });

  it("is keyed per checkout, so worktree suites do not serialize against each other", () => {
    // Each checkout mutates only its own files, so sharing one path across
    // them would block for nothing and let a killed worker in one checkout
    // stall probes in another.
    const digest = createHash("sha256").update(ROOT).digest("hex").slice(0, 12);
    expect(TURBO_PROBE_LOCK_PATH).toBe(join(tmpdir(), `mbe-turbo-probe-${digest}.lock`));
  });

  it("serializes two concurrent holders rather than interleaving them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "turbo-probe-lock-"));
    const log = join(dir, "log");
    const lock = join(dir, "lock");
    writeFileSync(log, "");
    try {
      const files = ["a", "b"].map((id) => {
        const file = join(dir, `holder-${id}.mjs`);
        writeFileSync(file, holderSource({ id, log, lock }));
        return file;
      });
      const results = await Promise.all(files.map(run));
      for (const { code, stderr } of results) expect(stderr, `exit ${code}`).toBe("");

      // Without the lock both children write start-a, start-b, end-a, end-b.
      // With it, one holder's pair closes before the other's opens.
      const lines = readFileSync(log, "utf8").trim().split("\n");
      expect(lines).toHaveLength(4);
      expect(lines[1]).toBe(`end-${lines[0].slice("start-".length)}`);
      expect(lines[3]).toBe(`end-${lines[2].slice("start-".length)}`);
      expect(existsSync(lock)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reclaims a lock whose holder died", () => {
    const dir = mkdtempSync(join(tmpdir(), "turbo-probe-lock-"));
    const lock = join(dir, "lock");
    writeFileSync(lock, JSON.stringify({ pid: 1, at: 0 }));
    try {
      expect(withTurboProbeLock(() => "ran", { lockPath: lock, staleMs: 1 })).toBe("ran");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("times out instead of hanging when the lock is held and fresh", () => {
    const dir = mkdtempSync(join(tmpdir(), "turbo-probe-lock-"));
    const lock = join(dir, "lock");
    writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() }));
    try {
      expect(() =>
        withTurboProbeLock(() => "never", { lockPath: lock, timeoutMs: 50, staleMs: 60_000 })
      ).toThrow(/turbo probe lock/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
