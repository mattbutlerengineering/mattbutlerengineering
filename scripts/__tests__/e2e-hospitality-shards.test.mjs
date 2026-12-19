import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, it, expect, beforeAll } from "vitest";
import { ensureWorkspaceBuild } from "../lib/ensure-workspace-build.mjs";
import { listAllShards, shardListKey } from "../lib/playwright-shard-list.mjs";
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
 * Balance by duration, not test count (#10014). Playwright slices the file-ordered
 * tests into contiguous shards by test count, weighted by PWTEST_SHARD_WEIGHTS. At
 * 1:1:1 the shards held 252 / 251 / 251 tests but ran 22.4 / 11.8 / 15.2 minutes
 * (run 46069938962, shard 1 = the slow availability specs; its 22.4 includes four
 * failing tests and their retries). Each test is costed at its baseline shard's
 * minutes per test, then the real `playwright test --list --shard` split under the
 * workflow's weights is summed per shard.
 */
describe("e2e.yml hospitality shard weights", () => {
  // The measured three-shard run the cost model is built from (#12752, run
  // 50369791369): shards at weights 27:40:33 spent 896 / 836 / 950 s executing tests.
  const MEASURED = { total: 3, weights: "27:40:33", seconds: [896, 836, 950] };
  const MAX_TO_MIN = 1.15;
  const total = getJob(WORKFLOW, "hospitality-e2e").strategy.matrix.shard.length;
  const weights = getStep(getJob(WORKFLOW, "hospitality-e2e"), "Run E2E tests").env
    .PWTEST_SHARD_WEIGHTS;

  const shardNumbers = Array.from({ length: total }, (_, i) => i + 1);
  const measuredShards = MEASURED.seconds.map((_, i) => i + 1);
  // Every listing the tests below read: each shard weighted, each shard unweighted (the
  // no-test-dropped check), and the measured three-shard split the cost model uses. One
  // priming pass covers all of them.
  const listings = [
    ...shardNumbers.flatMap((shard) => [
      { shard, weights },
      { shard, weights: undefined },
    ]),
    ...measuredShards.map((shard) => ({ shard, weights: MEASURED.weights, total: MEASURED.total })),
  ];

  const listOne = async ({ shard: current, weights: shardWeights, total: shardTotal = total }) => {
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
    let stdout;
    try {
      ({ stdout } = await execFileAsync(
        resolveWorkspaceBin("playwright", HOSPITALITY),
        ["test", "--list", "--reporter=json", `--shard=${current}/${shardTotal}`],
        { cwd: HOSPITALITY, env, encoding: "utf8", maxBuffer: 1 << 28 }
      ));
    } catch (error) {
      throw new Error(
        `playwright --list --shard=${current}/${shardTotal} exited ${error.code}: ` +
          `${error.message}\n${error.stderr ?? ""}`,
        { cause: error }
      );
    }
    const json = JSON.parse(stdout.slice(stdout.indexOf("{")));
    expect(json.errors).toEqual([]);
    const ids = [];
    const walk = (suite) => {
      for (const spec of suite.specs ?? []) {
        for (const t of spec.tests)
          ids.push(`${spec.file}:${spec.line}:${spec.title}:${t.projectName}`);
      }
      (suite.suites ?? []).forEach(walk);
    };
    json.suites.forEach(walk);
    return ids;
  };

  /** @type {Map<string, string[]>} */
  let lists = new Map();

  // The specs import rialto's dist/, absent in a fresh cloud session (#10179).
  // Builds only when missing or dev-mode, so CI (which builds first) pays nothing; throws,
  // never skips, if the artifact is still absent.
  //
  // The six listings then run together rather than one per test: each one transpiles the
  // whole spec tree (2.1s warm, 4.6s cold), they share no state and write nothing, and
  // run serially they were this file's whole 54.6s in CI's `Test (Node 22, rest)` leg.
  beforeAll(async () => {
    ensureWorkspaceBuild({ root: REPO_ROOT });
    lists = await listAllShards(listings, listOne);
  }, 300_000);

  const listShard = (current, shardWeights, shardTotal) => {
    const list = lists.get(
      shardListKey({ shard: current, weights: shardWeights, total: shardTotal })
    );
    // A listing the priming pass did not cover would otherwise read as an empty shard,
    // which both assertions below would happily accept.
    if (!list) throw new Error(`no listing primed for shard ${current} (${shardWeights})`);
    return list;
  };

  // Measured durations (#12752): at 27:40:33 over three shards the tests ran 896 / 836 /
  // 950 s (run 50369791369), the longest being the critical path. Four shards at
  // 20:28:29:23 split the real file-ordered tests 207 / 267 / 277 / 223 and, costed per
  // test from those measured shards, estimate 697 / 648 / 677 / 660 s. Coverage is
  // unchanged: the "exactly one shard" test below proves no test is dropped.
  it("uses the weights rebalanced from measured shard durations", () => {
    expect(weights).toBe("20:28:29:23");
  });

  it("gives one integer weight per shard", () => {
    const parts = weights.split(":");
    expect(parts).toHaveLength(total);
    for (const part of parts) expect(part).toMatch(/^[1-9]\d*$/);
  });

  // Ids repeat for parameterised tests, so compare the sorted lists, not sets.
  it("keeps every test in exactly one shard, so none is dropped", () => {
    const all = shardNumbers.flatMap((n) => listShard(n, weights));
    const unsharded = shardNumbers.flatMap((n) => listShard(n, undefined));
    expect(all.toSorted()).toEqual(unsharded.toSorted());
  }, 240_000);

  // Each test is costed at its measured shard's seconds per test (ids repeat for
  // parameterised tests, so the cost is shared across occurrences), then the real split
  // under the workflow's weights is summed per shard. `setup` is one test per shard and
  // is left out of both sides.
  const estimateSeconds = () => {
    const cost = new Map();
    const occurrences = new Map();
    for (const n of measuredShards) {
      const ids = listShard(n, MEASURED.weights, MEASURED.total).filter(
        (id) => !id.endsWith(":setup")
      );
      for (const id of ids) {
        cost.set(id, (cost.get(id) ?? 0) + MEASURED.seconds[n - 1] / ids.length);
        occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
      }
    }
    return shardNumbers.map((n) =>
      listShard(n, weights)
        .filter((id) => !id.endsWith(":setup"))
        .reduce((sum, id) => sum + cost.get(id) / occurrences.get(id), 0)
    );
  };

  it("estimates the longest shard within 1.15x of the shortest", () => {
    const seconds = estimateSeconds();
    expect(Math.max(...seconds) / Math.min(...seconds)).toBeLessThanOrEqual(MAX_TO_MIN);
  }, 240_000);

  it("estimates a critical path well under the measured three-shard 950 s", () => {
    expect(Math.max(...estimateSeconds())).toBeLessThan(800);
  }, 240_000);
});

describe("e2e.yml hospitality shards", () => {
  const shard = getJob(WORKFLOW, "hospitality-e2e");
  const result = getJob(WORKFLOW, "hospitality-e2e-result");

  it("runs four shards and lets all finish when one fails", () => {
    expect(shard.strategy.matrix.shard).toEqual([1, 2, 3, 4]);
    expect(shard.strategy["fail-fast"]).toBe(false);
  });

  it("takes the shard total from the matrix, so no shard can be left out", () => {
    const run = getStep(shard, "Run E2E tests");
    expect(run.run).toBe('pnpm --dir apps/hospitality test:e2e --shard="${SHARD}/${SHARD_TOTAL}"');
    expect(run.env).toMatchObject({
      SHARD: "${{ matrix.shard }}",
      SHARD_TOTAL: "${{ strategy.job-total }}",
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
    expect(result.needs).toEqual(["hospitality-e2e"]);
    // always(), so a cancelled run still publishes an `error` status (#10025).
    expect(result.if).toContain("always()");
    expect(result.if).toContain("needs.hospitality-e2e.result != 'skipped'");
    const step = getStep(result, "All shards passed");
    expect(step.env.SHARDS_RESULT).toBe("${{ needs.hospitality-e2e.result }}");
    expect(step.run).toContain('[ "$SHARDS_RESULT" = "success" ]');
  });
});
