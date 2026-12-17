import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const configPath = fileURLToPath(new URL("../../vitest.config.ts", import.meta.url));

/**
 * Vitest's default worker budget is `availableParallelism() - 1`, which is 3 on the 4-vCPU
 * `ubuntu-latest` runner. This package's suite is the longest task in CI's
 * `Test (Node 22, rest)` leg whenever its turbo cache misses (283.66s of that leg's 403s
 * `Run tests with coverage` step, run 49970036237), and at 3 workers a quarter of its
 * tracked time is `worker` rather than `tests` — the pool is waiting, not computing.
 * Oversubscribing recovers it: A/B/A/B on a 4-vCPU box, same commit, all 342 files and
 * 5,402 tests green in every cell, read 122.88/120.71s at vitest's default 3 against
 * 83.58/86.88s at 6 — mean 121.80 -> 85.23s, -30.0%, 4/4 non-overlapping.
 *
 * `maxWorkers` is a per-project option, and `splitByDom` spreads the preset's shared `test`
 * block into every project, so this one line sets it on `dom`, `dom-default-pool` and
 * `node` alike. They must agree: vitest throws when two projects in the same
 * `sequence.groupOrder` carry different `maxWorkers`. Nothing is skipped or loosened — the
 * same 5,387 assertions run, under the same `vmThreads` pool and the same coverage
 * thresholds (#10009).
 *
 * Measuring this locally needs `env -u VITEST_MAX_WORKERS`: `.claude/settings.json` sets
 * `VITEST_MAX_WORKERS=6` for every Claude session and the env var overrides the resolved
 * config, so a "default" cell run without it silently runs at 6.
 */
const MAX_WORKERS = /^\s*maxWorkers:\s*(\d+),$/m;

describe("the rialto suite does not leave runner cores idle", () => {
  it("sets maxWorkers above vitest's default budget for a 4-vCPU runner", () => {
    const match = MAX_WORKERS.exec(readFileSync(configPath, "utf8"));

    expect(match?.[1]).toBeDefined();
    expect(Number(match?.[1])).toBeGreaterThan(3);
  });
});
