/**
 * Every `e2e.yml` suite job restores turbo's cache before it builds.
 *
 * The three hospitality shards, marketing and gen each run `pnpm build` over a
 * workspace closure with no turbo cache in the job, so each one compiles that
 * closure from cold on every run. Measured locally on the hospitality closure
 * (`--filter '@mbe/hospitality^...' --filter '@mbe/users-service^...' --filter
 * '@mbe/reservations-service^...'`): 28.8s cold at 0/12 cached against 0.9s at
 * 12/12 (`FULL TURBO`), and the step reads 23-26s on CI. `ci.yml` already
 * saves this cache from `prepare` and restores it in Typecheck, Lint and all
 * four Test legs; a dispatched e2e run on a branch reads the default branch's
 * entry through the same `restore-keys` prefix, so the closure the PR did not
 * change replays instead of recompiling.
 *
 * Nothing about what the suites assert changes: turbo keys its cache on task
 * inputs, so a changed package still misses and still rebuilds.
 *
 * Refs #10009.
 */
import { describe, it, expect } from "vitest";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const E2E = loadWorkflow("e2e.yml");
const CI = loadWorkflow("ci.yml");

/** Suite jobs that compile a workspace closure before running Playwright. */
const BUILDING_JOBS = ["hospitality-e2e", "marketing-e2e", "gen-e2e"];

const indexOfStep = (job, name) =>
  job.steps.findIndex((s) => (name instanceof RegExp ? name.test(s.name ?? "") : s.name === name));

/** The pinned actions `ci.yml` uses, so the two files cannot drift apart. */
const ciTurboProxy = getStep(getJob(CI, "prepare"), "Cache for Turbo").uses;
const ciLocalCache = getStep(getJob(CI, "prepare"), "Restore turbo local cache");

describe("e2e.yml suite jobs restore the turbo cache (#10009)", () => {
  it.each(BUILDING_JOBS)("%s starts turbo's remote cache proxy", (jobId) => {
    const step = getStep(getJob(E2E, jobId), "Cache for Turbo");
    expect(step).not.toBeNull();
    expect(step.uses).toBe(ciTurboProxy);
  });

  it.each(BUILDING_JOBS)("%s restores turbo's local cache on ci.yml's key", (jobId) => {
    const step = getStep(getJob(E2E, jobId), "Restore turbo local cache");
    expect(step).not.toBeNull();
    // Same pin as ci.yml; its restore-only sub-action may differ (#14050).
    expect(step.uses).toMatch(/^actions\/cache(\/restore)?@/);
    expect(step.uses.split("@")[1]).toBe(ciLocalCache.uses.split("@")[1]);
    expect(step.with.path).toBe(ciLocalCache.with.path);
    expect(step.with.key).toBe(ciLocalCache.with.key);
    // The prefix fallback is what lets a branch read the default branch's
    // entry: the exact key carries `github.sha`, which never matches here.
    expect(step.with["restore-keys"]).toBe(ciLocalCache.with["restore-keys"]);
    expect(step.with["restore-keys"]).toContain("-turbo-");
  });

  it.each(BUILDING_JOBS)("%s caches before the first build, not after", (jobId) => {
    const job = getJob(E2E, jobId);
    const build = job.steps.findIndex((s) => (s.run ?? "").includes("pnpm build"));
    expect(build).toBeGreaterThan(-1);
    expect(indexOfStep(job, "Cache for Turbo")).toBeLessThan(build);
    expect(indexOfStep(job, "Restore turbo local cache")).toBeLessThan(build);
  });
});
