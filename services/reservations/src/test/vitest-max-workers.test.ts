import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * This suite is the LONGEST task in `ci.yml`'s `Test (Node 22, rest)` leg whenever its turbo
 * cache misses — 155.4s of that leg's run on job 155843928059, finishing last and so setting
 * the leg's tail. Vitest's default worker budget is `availableParallelism() - 1` = 3 on the
 * 4-vCPU runner, and at 3 this pool waits rather than computes: `import` is 48% of its tracked
 * time (814 modules evaluated 1,712 times across 362 isolated files), which is I/O and
 * transform work, not core work, so the cores sit idle while files load.
 *
 * Oversubscribing recovers it. A/B/A/B on a 4-vCPU box, same commit, `CI=1`, all 338 files and
 * 5,432 tests green in every cell: 99.89 / 101.94s at vitest's default 3 against 83.83 / 85.85s
 * at 6 — mean 100.92 -> 84.84s, -15.9%, ranges non-overlapping. With `--coverage`, the form the
 * leg actually runs: 120.15s at the default against 104.23s at 6 (-13.2%).
 *
 * Measuring this locally needs `env -u VITEST_MAX_WORKERS`: `.claude/settings.json` sets
 * `VITEST_MAX_WORKERS=6` for every Claude session and vitest applies that env var AFTER
 * resolving the config, overriding it, so a "default" cell run without it silently runs at 6
 * and reads flat.
 *
 * Nothing is skipped or loosened: the same 362 files and 5,795 tests run, under the same pool,
 * the same `testTimeout`/`hookTimeout` and the same coverage thresholds. Precedent in this repo
 * for the same root cause: `packages/rialto/vitest.config.ts` (-30.0%) and
 * `apps/hospitality/vitest.config.ts` (-12.3%), both pinned the same way. Refs #10009.
 */
const MAX_WORKERS = /^\s*maxWorkers:\s*(\d+),$/m;

const configPath = fileURLToPath(new URL("../../vitest.config.ts", import.meta.url));

describe("the reservations suite does not leave runner cores idle", () => {
  it("sets maxWorkers above vitest's default budget for a 4-vCPU runner", () => {
    const match = MAX_WORKERS.exec(readFileSync(configPath, "utf8"));

    expect(match?.[1]).toBeDefined();
    expect(Number(match?.[1])).toBeGreaterThan(3);
  });
});
