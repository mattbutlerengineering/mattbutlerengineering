/**
 * Every push-proportional job that builds the `@mbe/cli` closure restores
 * turbo's cache first.
 *
 * `ci.yml` saves a turbo cache from `prepare` and restores it in `static-checks`
 * and the test legs, and #10603/#10606 gave `e2e.yml`, `apps-visual.yml` and
 * `e2e-screenshots.yml` the same two steps. Three workflows that run on every
 * push to `main` were left out, so each compiled the CLI's dependency closure
 * from cold for a payload of 1-15s of real work:
 *
 *   revert-watchdog.yml  `on-success`   Build CLI 18s median (n=39) of a 57s job
 *   post-merge.yml       `regenerate`   Build CLI 18s median (n=20) of a 62s job
 *   adr-check.yml        `check-adr`    Build dependencies 21s (n=20) of a 50s job
 *
 * Measured locally on that closure, `.turbo/cache` moved aside and every
 * `dist/` in the closure removed between halves: 16.14s at `Cached: 0, 5`
 * against 128ms at `Cached: 5, 5` (`>>> FULL TURBO`), with `tools/cli/dist`
 * restored from the cache.
 *
 * Nothing about what these jobs assert changes. Turbo keys its cache on task
 * inputs, so a package the commit changed still misses and still rebuilds —
 * verified by appending a line to `tools/cli/src/check-adr.ts`, which took the
 * run to `Cached: 4, 5`.
 *
 * Refs #10009.
 */
import { describe, it, expect } from "vitest";
import { getJob, getStep, jobRunText, listWorkflowFiles, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");

/** The pinned actions `ci.yml` uses, so the files cannot drift apart. */
const ciTurboProxy = getStep(getJob(CI, "prepare"), "Cache for Turbo").uses;
const ciLocalCache = getStep(getJob(CI, "prepare"), "Restore turbo local cache");

/** `<workflow file>` -> job ids this PR gave the cache steps to. */
const COVERED = {
  "revert-watchdog.yml": ["on-failure", "on-success", "reopen-culprit-issues"],
  "adr-check.yml": ["check-adr"],
};

/** Already cached before this PR; listed so the completeness guard stays whole. */
const ALREADY_CACHED = { "ci.yml": ["static-checks"] };

const CASES = Object.entries(COVERED).flatMap(([file, ids]) => ids.map((id) => [file, id]));

/**
 * Triggers that fire once per push or pull-request event, so the cold build is
 * paid at the repository's push rate. A `schedule:`-only workflow pays it a
 * handful of times a day and is deliberately out of scope (standing rule 41).
 */
const PUSH_TRIGGERS = [
  "push",
  "pull_request",
  "pull_request_target",
  "workflow_run",
  "merge_group",
  // No workflow declares `workflow_call` today; listed so one that does is
  // covered rather than silently skipped.
  "workflow_call",
];

/**
 * Matches the closure spec itself, not one spelling of one invocation of it.
 * `--filter @mbe/cli...`, `--filter=@mbe/cli...`, `--filter "@mbe/cli..."` and
 * `pnpm --filter @mbe/cli... build` all build the same five tasks, and a guard
 * that reads only the first fails OPEN on the other three. The equals form is
 * in live use in this repo (`ci.yml`'s `--filter='./packages/*'`), so it is not
 * a hypothetical spelling.
 *
 * Known blind spot: `jobRunText` reads `run:` only, so a closure build moved
 * into a composite action would not be seen here.
 */
const buildsCliClosure = (job) => /@mbe\/cli\.\.\./.test(jobRunText(job));

const indexOfStep = (job, name) =>
  job.steps.findIndex((s) => (name instanceof RegExp ? name.test(s.name ?? "") : s.name === name));

describe("push-proportional CLI-closure builds restore the turbo cache (#10009)", () => {
  it.each(CASES)("%s %s starts turbo's remote cache proxy", (file, jobId) => {
    const job = getJob(loadWorkflow(file), jobId);
    expect(job, `${file} has no job ${jobId}`).not.toBeNull();
    const step = getStep(job, "Cache for Turbo");
    expect(step, `${file} ${jobId} has no "Cache for Turbo" step`).not.toBeNull();
    expect(step.uses).toBe(ciTurboProxy);
  });

  it.each(CASES)("%s %s restores turbo's local cache on ci.yml's key", (file, jobId) => {
    const step = getStep(getJob(loadWorkflow(file), jobId), "Restore turbo local cache");
    expect(step, `${file} ${jobId} has no "Restore turbo local cache" step`).not.toBeNull();
    // Same pin as ci.yml; its restore-only sub-action may differ (#14050).
    expect(step.uses).toMatch(/^actions\/cache(\/restore)?@/);
    expect(step.uses.split("@")[1]).toBe(ciLocalCache.uses.split("@")[1]);
    expect(step.with.path).toBe(ciLocalCache.with.path);
    expect(step.with.key).toBe(ciLocalCache.with.key);
    // The prefix fallback is what lets this workflow read the entry `ci.yml`
    // saved: the exact key carries `github.sha`, which rarely matches here.
    expect(step.with["restore-keys"]).toBe(ciLocalCache.with["restore-keys"]);
    expect(step.with["restore-keys"]).toContain("-turbo-");
  });

  it.each(CASES)("%s %s caches before the first build, not after", (file, jobId) => {
    const job = getJob(loadWorkflow(file), jobId);
    const build = job.steps.findIndex((s) => (s.run ?? "").includes("pnpm build"));
    expect(build).toBeGreaterThan(-1);
    expect(indexOfStep(job, "Cache for Turbo")).toBeLessThan(build);
    expect(indexOfStep(job, "Restore turbo local cache")).toBeLessThan(build);
  });

  // The guard: derive the set from the workflows rather than trusting the list
  // above, so a new push-triggered job that builds the CLI closure cannot be
  // added uncached, and a job renamed or deleted out of a covered workflow is
  // reported instead of silently skipped.
  it("covers every push-proportional job that builds the CLI closure", () => {
    const expected = Object.entries({ ...COVERED, ...ALREADY_CACHED })
      .flatMap(([file, ids]) => ids.map((id) => `${file} ${id}`))
      .sort();
    const found = [];
    for (const file of listWorkflowFiles()) {
      const wf = loadWorkflow(file);
      if (!PUSH_TRIGGERS.some((t) => t in wf.on)) continue;
      for (const [jobId, job] of Object.entries(wf.jobs)) {
        if (buildsCliClosure(job)) found.push(`${file} ${jobId}`);
      }
    }
    expect(found.sort()).toEqual(expected);
  });
});
