/**
 * `apps-visual.yml` and `e2e-screenshots.yml` restore turbo's cache before they build.
 *
 * Same root cause #10603 fixed in `e2e.yml`: a workflow outside `ci.yml` has no
 * turbo cache in the job, so every run compiles its workspace closure from
 * cold. Measured on CI: `Build hospitality's workspace dependencies (dist
 * exports)` 19-32s per `Visual Regression (hospitality)` job, `Build the
 * workspace dependencies marketing imports` 14-17s, and `Build hospitality and
 * dependencies` 44-61s per `Capture E2E Screenshots` job. `e2e.yml`'s own
 * shards read 1s on the first run after #10603 merged.
 *
 * Nothing about what these suites assert changes: turbo keys its cache on task
 * inputs and on the `VITE_*` / `PUBLIC_*` env it declares, so a changed package
 * — or a build step run with different `VITE_*` values — still misses and still
 * rebuilds. Neither build step sets any `VITE_*`, which is why the entry
 * `ci.yml` saves is the one these jobs read.
 *
 * Refs #10009.
 */
import { describe, it, expect } from "vitest";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");

/** Jobs that compile a workspace closure outside `ci.yml` and `e2e.yml`. */
const BUILDING_JOBS = [
  ["apps-visual.yml", "hospitality-visual"],
  ["apps-visual.yml", "marketing-visual"],
  ["e2e-screenshots.yml", "screenshots"],
];

const indexOfStep = (job, name) => job.steps.findIndex((s) => (s.name ?? "") === name);

/** The pinned actions `ci.yml` uses, so the files cannot drift apart. */
const ciTurboProxy = getStep(getJob(CI, "prepare"), "Cache for Turbo").uses;
const ciLocalCache = getStep(getJob(CI, "prepare"), "Restore turbo local cache");

describe("visual and screenshot jobs restore the turbo cache (#10009)", () => {
  it.each(BUILDING_JOBS)("%s %s starts turbo's remote cache proxy", (file, jobId) => {
    const step = getStep(getJob(loadWorkflow(file), jobId), "Cache for Turbo");
    expect(step).not.toBeNull();
    expect(step.uses).toBe(ciTurboProxy);
  });

  it.each(BUILDING_JOBS)("%s %s restores turbo's local cache on ci.yml's key", (file, jobId) => {
    const step = getStep(getJob(loadWorkflow(file), jobId), "Restore turbo local cache");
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

  it.each(BUILDING_JOBS)("%s %s caches before the first build, not after", (file, jobId) => {
    const job = getJob(loadWorkflow(file), jobId);
    const build = job.steps.findIndex((s) => (s.run ?? "").includes("pnpm build"));
    expect(build).toBeGreaterThan(-1);
    expect(indexOfStep(job, "Cache for Turbo")).toBeLessThan(build);
    expect(indexOfStep(job, "Restore turbo local cache")).toBeLessThan(build);
  });

  it("neither build step sets a VITE_* value, so the cached entry is the one ci.yml saved", () => {
    for (const [file, jobId] of BUILDING_JOBS) {
      const job = getJob(loadWorkflow(file), jobId);
      const build = job.steps.find((s) => (s.run ?? "").includes("pnpm build"));
      const env = Object.keys(build.env ?? {});
      expect(env.filter((k) => k.startsWith("VITE_") || k.startsWith("PUBLIC_"))).toEqual([]);
    }
  });
});
