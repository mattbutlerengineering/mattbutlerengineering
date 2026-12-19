/**
 * #12753: `e2e-screenshots.yml` ran 973+ tests on one runner for 23.1 minutes
 * (run 50370119874). Splitting across two isolated Playwright runners keeps
 * two workers per runner, auth setup per runner, upload on failure, the
 * complete test suite, and the original `e2e-screenshots` artifact name (via a
 * `combine` job that supports failed-job reruns).
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import { ensureWorkspaceBuild } from "../lib/ensure-workspace-build.mjs";
import { listAllShards, shardListKey } from "../lib/playwright-shard-list.mjs";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";
import { resolveWorkspaceBin } from "../lib/workspace-bin.mjs";

const execFileAsync = promisify(execFile);

const WORKFLOW = loadWorkflow("e2e-screenshots.yml");
const REPO_ROOT = new URL("../..", import.meta.url).pathname;
const HOSPITALITY = new URL("../../apps/hospitality", import.meta.url).pathname;

describe("e2e-screenshots.yml splits Hospitality screenshots across two isolated shards (#12753)", () => {
  const screenshots = getJob(WORKFLOW, "screenshots");
  const combine = getJob(WORKFLOW, "combine");

  it("runs a 2-shard matrix with fail-fast disabled so both shards finish on failure", () => {
    expect(screenshots.strategy?.matrix?.shard).toEqual([1, 2]);
    expect(screenshots.strategy?.["fail-fast"]).toBe(false);
  });

  it("passes shard coordinates from the matrix and keeps 2 workers per runner", () => {
    const run = getStep(screenshots, "Run E2E tests");
    expect(run.run).toBe('pnpm --dir apps/hospitality test:e2e --shard="${SHARD}/${SHARD_TOTAL}"');
    expect(run.env).toMatchObject({
      SHARD: "${{ matrix.shard }}",
      SHARD_TOTAL: "${{ strategy.job-total }}",
      HOSPITALITY_E2E_WORKERS: "2",
    });
  });

  it("uploads per-shard screenshots even on failure with overwrite enabled for reruns", () => {
    const upload = screenshots.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"));
    expect(upload).toBeDefined();
    expect(upload.if).toBe("always()");
    expect(upload.with.name).toBe("e2e-screenshots-shard-${{ matrix.shard }}");
    expect(upload.with.path).toBe("apps/hospitality/e2e/screenshots/");
    expect(upload.with.overwrite).toBe(true);
  });

  it("combines both shards into the original e2e-screenshots artifact and supports reruns", () => {
    expect(combine).not.toBeNull();
    expect(combine.needs).toEqual(["screenshots"]);
    expect(combine.if).toContain("!cancelled()");
    expect(combine.if).toContain("needs.screenshots.result != 'skipped'");

    const download = combine.steps.find((s) => s.uses?.startsWith("actions/download-artifact@"));
    expect(download).toBeDefined();
    expect(download.with.pattern).toBe("e2e-screenshots-shard-*");
    expect(download.with["merge-multiple"]).toBe(true);

    const upload = combine.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"));
    expect(upload).toBeDefined();
    expect(upload.with.name).toBe("e2e-screenshots");
    expect(upload.with.overwrite).toBe(true);
    expect(upload.with["retention-days"]).toBe(30);
  });
});

describe("e2e-screenshots.yml 2-shard Playwright inventory (#12753)", () => {
  const shards = getJob(WORKFLOW, "screenshots").strategy?.matrix?.shard ?? [1, 2];
  const total = shards.length;

  const listings = [
    ...shards.map((shard) => ({ shard, total, weights: undefined })),
    { shard: 1, total: 1, weights: undefined },
  ];

  const listOne = async ({ shard: current, total: shardTotal }) => {
    const env = {
      ...process.env,
      E2E_AUTH0_DOMAIN: "x",
      E2E_AUTH0_CLIENT_ID: "x",
      E2E_AUTH0_AUDIENCE: "x",
      E2E_AUTH_EMAIL: "x",
      E2E_AUTH_PASSWORD: "x",
    };
    delete env.PWTEST_SHARD_WEIGHTS;
    const args = ["test", "--list", "--reporter=json"];
    if (shardTotal > 1) args.push(`--shard=${current}/${shardTotal}`);
    const { stdout } = await execFileAsync(resolveWorkspaceBin("playwright", HOSPITALITY), args, {
      cwd: HOSPITALITY,
      env,
      encoding: "utf8",
      maxBuffer: 1 << 28,
    });
    const json = JSON.parse(stdout.slice(stdout.indexOf("{")));
    expect(json.errors).toEqual([]);
    const ids = [];
    const walk = (suite) => {
      for (const spec of suite.specs ?? []) {
        for (const t of spec.tests) {
          ids.push(`${spec.file}:${spec.line}:${spec.title}:${t.projectName}`);
        }
      }
      (suite.suites ?? []).forEach(walk);
    };
    json.suites.forEach(walk);
    return ids;
  };

  /** @type {Map<string, string[]>} */
  let lists = new Map();

  beforeAll(async () => {
    ensureWorkspaceBuild({ root: REPO_ROOT });
    lists = await listAllShards(listings, listOne);
  }, 300_000);

  const listFor = (shard, shardTotal) => {
    const ids = lists.get(shardListKey({ shard, total: shardTotal, weights: undefined }));
    if (!ids) throw new Error(`missing listing for ${shard}/${shardTotal}`);
    return ids;
  };

  it("runs auth setup on every shard and matches the unsharded Playwright inventory exactly", () => {
    const unsharded = listFor(1, 1);
    const unshardedSetup = unsharded.filter((id) => id.endsWith(":setup"));
    const unshardedTests = unsharded.filter((id) => !id.endsWith(":setup"));

    expect(unshardedSetup.length).toBeGreaterThan(0);
    for (const shard of shards) {
      const shardSetup = listFor(shard, total).filter((id) => id.endsWith(":setup"));
      expect(shardSetup.toSorted()).toEqual(unshardedSetup.toSorted());
    }

    const shardedTests = shards.flatMap((shard) =>
      listFor(shard, total).filter((id) => !id.endsWith(":setup"))
    );
    expect(shardedTests.toSorted()).toEqual(unshardedTests.toSorted());
  });
});
