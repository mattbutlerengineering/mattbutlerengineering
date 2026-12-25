import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, it, expect, beforeAll } from "vitest";
import { FULL_HOSPITALITY_SHARDS, FULL_HOSPITALITY_SHARD_WEIGHTS } from "../e2e-select-specs.mjs";
import { ensureWorkspaceBuild } from "../lib/ensure-workspace-build.mjs";
import {
  listAllShards,
  partitionWeightedShards,
  shardListKey,
} from "../lib/playwright-shard-list.mjs";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";
import { resolveWorkspaceBin } from "../lib/workspace-bin.mjs";

const execFileAsync = promisify(execFile);

const WORKFLOW = loadWorkflow("e2e.yml");
const REPO_ROOT = new URL("../..", import.meta.url).pathname;
const HOSPITALITY = new URL("../../apps/hospitality", import.meta.url).pathname;
const LOCALE_SWEEP = new URL("../../apps/hospitality/e2e/locale-sweep.spec.ts", import.meta.url);

/**
 * The hospitality suite sat at its 20-minute limit: 14 to 19 minutes when it
 * finished, `cancelled` with its last tests unrun when it did not (#8038). Two
 * workers on one runner barely helped, because they contend for one Vite dev
 * server (11.0 to 11.9 minutes, and a new networkidle timeout), so the suite is
 * split across runners, each with its own server, Postgres and Redis, and one
 * worker as before. Two runners reached the limit again as the availability specs
 * grew (18 to 19 minutes, then `cancelled` with every test passed on #8137), so
 * there are three. Shard 1 then grew to 235 tests in 16.8 to 18.3 minutes and was
 * `cancelled` during teardown with every test passed (#8797), so the limit is 30
 * minutes: room for a full shard to finish and report, while a hung run still ends.
 * When a shard's tests near 20 minutes again, add a shard rather than more time.
 */
/**
 * `Hospitality E2E` is to become a required check (#9834). A workflow-level
 * `paths:` filter means a PR outside it gets no check at all, and a required
 * check that never reports leaves the PR blocked forever. The `changes` job
 * decides instead: a skipped job still reports, and a skipped check passes.
 */
describe("e2e.yml always reports Hospitality E2E", () => {
  // Dispatched after CI Gate by e2e-after-ci.yml (#10025), so no `pull_request`
  // trigger and no `paths:` filter exist. The `changes` job still publishes
  // `skipped` as a success status for a suite outside the diff.
  it("is dispatched, with no workflow-level paths filter", () => {
    expect(WORKFLOW.on.pull_request).toBeUndefined();
    const dispatch = WORKFLOW.on.workflow_dispatch;
    expect(dispatch.paths).toBeUndefined();
    expect(dispatch["paths-ignore"]).toBeUndefined();
  });

  it("skips the result job, rather than leaving it out, when the shards skip", () => {
    const result = getJob(WORKFLOW, "hospitality-e2e-result");
    expect(result.name).toBe("Hospitality E2E");
    expect(result.if).toContain("needs.hospitality-e2e.result != 'skipped'");
  });
});

/**
 * Balance by duration, not test count (#10014, #12752). Playwright slices the
 * file-ordered tests into contiguous shards by test count, weighted by
 * PWTEST_SHARD_WEIGHTS. Measured across two full 8-shard runs (50769461736 and
 * 50751284410) at 10:10:14:15:15:13:12:11, `Run E2E tests` averaged
 * 387 / 253 / 396 / 367 / 220 / 253 / 274 / 289 s (1.80x max/min skew).
 * Recalibrating via contiguous cumulative-duration inversion to
 * 8:10:11:12:16:17:14:12 cuts the critical-path shard from ~396s to ~327s
 * (~1.25x max/min, bounded by whole-file sharding) while keeping one worker
 * per backend. Each test is costed from its measured 8-shard baseline seconds
 * per test, then the real `playwright test --list --shard` split under the
 * workflow's weights is summed per shard and checked against the real
 * unsharded Playwright `--list` output.
 */
describe("e2e.yml hospitality shard weights", () => {
  const BASELINE_WEIGHTS = "10:10:14:15:15:13:12:11";
  const BASELINE_SECONDS = [387, 253, 396, 367, 220, 253, 274, 289];
  const MAX_TO_MIN = 1.3;
  const total = FULL_HOSPITALITY_SHARDS.length;
  const weights = FULL_HOSPITALITY_SHARD_WEIGHTS;

  const shardNumbers = Array.from({ length: total }, (_, i) => i + 1);
  // Every real Playwright CLI listing needed: the workflow's 8 weighted shards plus
  // the unsharded inventory (total: 1). The historical baseline shard split is derived
  // from the unsharded inventory via `partitionWeightedShards`, which is cross-checked
  // below against the 8 real weighted Playwright shard listings so any sharding drift
  // fails loudly without spawning 8 extra Playwright processes.
  const listings = [
    { shard: 1, total: 1, weights: undefined },
    ...shardNumbers.map((shard) => ({ shard, total, weights })),
  ];

  const listOne = async ({ shard: current, total: shardTotal, weights: shardWeights }) => {
    const env = {
      ...process.env,
      // auth.setup.ts throws on load without these, which drops the setup test.
      E2E_AUTH0_DOMAIN: "x",
      E2E_AUTH0_CLIENT_ID: "x",
      E2E_AUTH0_AUDIENCE: "x",
      E2E_AUTH_EMAIL: "x",
      E2E_AUTH_PASSWORD: "x",
    };
    if (shardWeights) env.PWTEST_SHARD_WEIGHTS = shardWeights;
    else delete env.PWTEST_SHARD_WEIGHTS;
    const args = ["test", "--list", "--reporter=json"];
    if (shardTotal > 1) args.push(`--shard=${current}/${shardTotal}`);
    let stdout;
    try {
      ({ stdout } = await execFileAsync(resolveWorkspaceBin("playwright", HOSPITALITY), args, {
        cwd: HOSPITALITY,
        env,
        encoding: "utf8",
        maxBuffer: 1 << 28,
      }));
    } catch (error) {
      throw new Error(
        `playwright --list (${current}/${shardTotal}) exited ${error.code}: ` +
          `${error.message}\n${error.stderr ?? ""}`,
        { cause: error }
      );
    }
    const json = JSON.parse(stdout.slice(stdout.indexOf("{")));
    expect(json.errors).toEqual([]);
    const entries = [];
    const walk = (suite) => {
      for (const spec of suite.specs ?? []) {
        for (const t of spec.tests) {
          entries.push({
            id: `${spec.file}:${spec.line}:${spec.title}:${t.projectName}`,
            file: spec.file,
            projectName: t.projectName,
            skipped: t.expectedStatus === "skipped",
          });
        }
      }
      (suite.suites ?? []).forEach(walk);
    };
    json.suites.forEach(walk);
    return entries;
  };

  /** @type {Map<string, Array<{ id: string, file: string, projectName: string, skipped: boolean }>>} */
  let lists = new Map();

  // The specs import rialto's dist/, absent in a fresh cloud session (#10179).
  // Builds only when missing or dev-mode, so CI (which builds first) pays nothing; throws,
  // never skips, if the artifact is still absent.
  //
  // Listings run together after priming the transpile cache rather than serially.
  beforeAll(async () => {
    ensureWorkspaceBuild({ root: REPO_ROOT });
    lists = await listAllShards(listings, listOne);
  }, 300_000);

  const listShardEntries = (current, shardTotal, shardWeights) => {
    const list = lists.get(
      shardListKey({ shard: current, total: shardTotal, weights: shardWeights })
    );
    // A listing the priming pass did not cover would otherwise read as an empty shard,
    // which both assertions below would happily accept.
    if (!list) {
      throw new Error(`no listing primed for shard ${current}/${shardTotal} (${shardWeights})`);
    }
    return list;
  };

  const listShard = (current, shardTotal, shardWeights) =>
    listShardEntries(current, shardTotal, shardWeights).map((entry) => entry.id);

  const parallelSpecFiles = (entries) => {
    const seen = new Set();
    const parallel = new Set();
    for (const entry of entries) {
      if (seen.has(entry.file)) continue;
      seen.add(entry.file);
      const source = readFileSync(join(HOSPITALITY, "e2e", entry.file), "utf8");
      if (/^test\.describe\.configure\(\{\s*mode:\s*["']parallel["']\s*\}\);?$/m.test(source)) {
        parallel.add(entry.file);
      }
    }
    return parallel;
  };

  // Measured durations across full 8-shard runs 50769461736 and 50751284410:
  // 10:10:14:15:15:13:12:11 averaged 387 / 253 / 396 / 367 / 220 / 253 / 274 / 289 s
  // (1.80x skew). Recalibrated for the ADR-041 availability V2 cutover (667 tests)
  // to 8:13:10:14:14:15:14:12 (~283-328s, 1.16x max/min) while keeping 1 worker per backend.
  // #13930: guest-assistant.spec.ts moved a whole file between shards (1.55x); the
  // estimate under 8:12:11:14:14:16:13:12 is 1.19x, max 333s.
  it("uses the 8-shard weights rebalanced from measured shard durations", () => {
    expect(weights).toBe("8:12:11:14:14:16:13:12");
  });

  it("gives one integer weight per shard summing to 100", () => {
    const parts = weights.split(":");
    expect(parts).toHaveLength(total);
    let sum = 0;
    for (const part of parts) {
      expect(part).toMatch(/^[1-9]\d*$/);
      sum += Number(part);
    }
    expect(sum).toBe(100);
  });

  // Ids repeat for parameterised tests, so compare sorted lists, not sets.
  // `setup` (auth.setup.ts) intentionally runs once per shard; every chromium test
  // must appear in exactly one shard and match the real unsharded `--list` output.
  it("keeps every test in exactly one shard and matches unsharded Playwright output", () => {
    const unsharded = listShard(1, 1, undefined);
    const unshardedSetup = unsharded.filter((id) => id.endsWith(":setup"));
    const unshardedTests = unsharded.filter((id) => !id.endsWith(":setup"));

    for (const n of shardNumbers) {
      const shardSetup = listShard(n, total, weights).filter((id) => id.endsWith(":setup"));
      expect(shardSetup.toSorted()).toEqual(unshardedSetup.toSorted());
    }

    const shardedTests = shardNumbers.flatMap((n) =>
      listShard(n, total, weights).filter((id) => !id.endsWith(":setup"))
    );
    expect(shardedTests.toSorted()).toEqual(unshardedTests.toSorted());
  }, 240_000);

  it("estimates the longest shard within 1.3x of the shortest and faster than the old 8-shard baseline", () => {
    const unshardedEntries = listShardEntries(1, 1, undefined);
    const setupIds = unshardedEntries
      .filter((entry) => entry.projectName === "setup")
      .map((entry) => entry.id);
    const chromiumEntries = unshardedEntries.filter((entry) => entry.projectName !== "setup");
    const parallelFiles = parallelSpecFiles(chromiumEntries);

    // Cross-check the pure partitioner against Playwright's real weighted shard output
    // before using it to reconstruct the historical baseline shards.
    const predictedWeighted = partitionWeightedShards(chromiumEntries, parallelFiles, weights);
    const realWeighted = shardNumbers.map((n) =>
      listShardEntries(n, total, weights)
        .filter((entry) => entry.projectName !== "setup")
        .map((entry) => entry.id)
    );
    expect(predictedWeighted).toEqual(realWeighted);

    const baselinePartitions = partitionWeightedShards(
      chromiumEntries,
      parallelFiles,
      BASELINE_WEIGHTS
    ).map((ids) => [...setupIds, ...ids]);

    const cost = new Map();
    const count = new Map();
    baselinePartitions.forEach((ids, index) => {
      ids.forEach((id) => {
        cost.set(id, (cost.get(id) ?? 0) + BASELINE_SECONDS[index] / ids.length);
        count.set(id, (count.get(id) ?? 0) + 1);
      });
    });
    const seconds = shardNumbers.map((n) =>
      listShard(n, total, weights).reduce((sum, id) => sum + cost.get(id) / count.get(id), 0)
    );
    expect(Math.max(...seconds) / Math.min(...seconds)).toBeLessThanOrEqual(MAX_TO_MIN);
    expect(Math.max(...seconds)).toBeLessThan(Math.max(...BASELINE_SECONDS));
  }, 240_000);
});

describe("e2e.yml hospitality shards", () => {
  const shard = getJob(WORKFLOW, "hospitality-e2e");
  const result = getJob(WORKFLOW, "hospitality-e2e-result");

  it("scales shards dynamically from changes (8 shards on full runs) and lets all finish when one fails (#12958)", () => {
    expect(shard.strategy.matrix.shard).toBe(
      "${{ fromJson(needs.changes.outputs.hospitality_shards || '[1]') }}"
    );
    expect(FULL_HOSPITALITY_SHARDS).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(shard.strategy["fail-fast"]).toBe(false);
  });

  it("takes the shard total from the matrix, so no shard can be left out", () => {
    const run = getStep(shard, "Run E2E tests");
    expect(run.run).toContain(
      'pnpm --dir apps/hospitality test:e2e --shard="${SHARD}/${SHARD_TOTAL}"'
    );
    expect(run.env).toMatchObject({
      SHARD: "${{ matrix.shard }}",
      SHARD_TOTAL: "${{ strategy.job-total }}",
      PWTEST_SHARD_WEIGHTS: "${{ needs.changes.outputs.hospitality_shard_weights }}",
      SPEC_MODE: "${{ needs.changes.outputs.hospitality_mode }}",
      SPEC_FILES: "${{ needs.changes.outputs.hospitality_specs }}",
    });
  });

  // Sharding keeps a file whole unless the file opts out, and this one is the
  // largest by far (126 of 355 tests when it opted out). One worker per shard
  // means parallel mode only lets the file split; its tests never overlap.
  it("lets the locale sweep split across the shards", () => {
    expect(readFileSync(LOCALE_SWEEP, "utf8")).toMatch(
      /^test\.describe\.configure\(\{ mode: "parallel" \}\);$/m
    );
  });

  it("names a shard's artifacts after it, so uploads cannot collide", () => {
    for (const step of ["Upload failure artifacts", "Upload E2E environment diagnostics"]) {
      expect(getStep(shard, step).with.name).toContain("${{ matrix.shard }}");
    }
  });

  it("gives each shard 30 minutes, so a full shard is not cancelled during teardown", () => {
    expect(shard["timeout-minutes"]).toBe(30);
  });

  it("reports one combined result under the original check name", () => {
    expect(result.name).toBe("Hospitality E2E");
    expect(result.needs).toEqual(["changes", "hospitality-e2e"]);
    // always(), so a cancelled run still publishes an `error` status (#10025).
    expect(result.if).toContain("always()");
    expect(result.if).toContain("needs.hospitality-e2e.result != 'skipped'");
    const step = getStep(result, "All shards passed");
    expect(step.env.SHARDS_RESULT).toBe("${{ needs.hospitality-e2e.result }}");
    expect(step.run).toContain('[ "$SHARDS_RESULT" = "success" ]');
  });
});
