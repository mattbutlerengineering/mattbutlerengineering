/**
 * Every `rialto-web-e2e.yml` job that builds restores turbo's cache first.
 *
 * `visual` and `functional` each run `pnpm build --filter
 * @mattbutlerengineering/rialto`, and neither job had a turbo cache, so each
 * compiled rialto from cold on every run: 9-16s (median 12s) per job, ~24s a
 * run across ~154 runs a week. This was the last entry in the `pnpm
 * build`-with-no-turbo-cache list that #10603 (`e2e.yml`) and #10606
 * (`apps-visual.yml`, `e2e-screenshots.yml`) worked through.
 *
 * Over the 30 newest runs `packages/rialto`'s build inputs changed on 15, so
 * about half these runs replay rialto from `ci.yml`'s entry instead of
 * recompiling. That one step is the whole of the saving: this workflow has no
 * closure step, and the `pnpm --filter @mbe/types build` / `pnpm --filter
 * @mbe/api-client build` calls inside `apps/rialto-web`'s own `build` script
 * are pnpm's workspace filter, not turbo's — both packages' `build` is a plain
 * `tsc`, so they never read `.turbo/cache`.
 *
 * Nothing about what the suites assert changes. For the rialto build, turbo's
 * declared inputs cover the package's `src/**` and build config, so a change
 * that can alter its dist misses and rebuilds; `turbo.json`'s `build` task
 * also declares `env: ["VITE_*", "PUBLIC_*"]`, so a build carrying different
 * values can never replay another's output.
 *
 * That safety property is NOT general, which is why the CSP build stays off
 * turbo — see the `keeps the CSP build off turbo` test below.
 *
 * Refs #10009.
 */
import { describe, it, expect } from "vitest";
import { getJob, getStep, jobRunText, loadWorkflow } from "../lib/workflow.mjs";

const RWE = loadWorkflow("rialto-web-e2e.yml");
const CI = loadWorkflow("ci.yml");

/** Jobs that compile a workspace closure before running Playwright. */
const BUILDING_JOBS = ["visual", "functional"];

/**
 * Any invocation that builds, in any spelling. Matches the THING, not one
 * spelling of one invocation of it (#10689): `pnpm build --filter X`,
 * `--filter=X`, `pnpm --filter X build`, `pnpm turbo run build`, `npx turbo
 * run build` and `pnpm --dir X build` all match. Over-matching fails closed
 * (a non-building job in the derived set goes red), which is the safe
 * direction. Residual gap: a build hidden behind a composite action's
 * `uses:`, which `jobRunText` cannot see.
 */
const BUILDS = /\b(?:pnpm|npx|yarn|turbo)\b[^\n]*\bbuild\b/;

const indexOfStep = (job, name) => job.steps.findIndex((s) => (s.name ?? "") === name);

/** The pinned actions `ci.yml` uses, so the two files cannot drift apart. */
const ciTurboProxy = getStep(getJob(CI, "prepare"), "Cache for Turbo").uses;
const ciLocalCache = getStep(getJob(CI, "prepare"), "Restore turbo local cache");

describe("rialto-web-e2e.yml building jobs restore the turbo cache (#10009)", () => {
  it.each(BUILDING_JOBS)("%s starts turbo's remote cache proxy", (jobId) => {
    const step = getStep(getJob(RWE, jobId), "Cache for Turbo");
    expect(step).not.toBeNull();
    expect(step.uses).toBe(ciTurboProxy);
  });

  it.each(BUILDING_JOBS)("%s restores turbo's local cache on ci.yml's key", (jobId) => {
    const step = getStep(getJob(RWE, jobId), "Restore turbo local cache");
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

  it.each(BUILDING_JOBS)("%s caches before its first build, not after", (jobId) => {
    const job = getJob(RWE, jobId);
    const build = job.steps.findIndex((s) => BUILDS.test(s.run ?? ""));
    const proxy = indexOfStep(job, "Cache for Turbo");
    const local = indexOfStep(job, "Restore turbo local cache");
    expect(build).toBeGreaterThan(-1);
    // Assert presence first: a missing step indexes -1, which would satisfy
    // `toBeLessThan(build)` and make this assertion vacuous.
    expect(proxy).toBeGreaterThan(-1);
    expect(local).toBeGreaterThan(-1);
    expect(proxy).toBeLessThan(build);
    expect(local).toBeLessThan(build);
  });

  // With complete build inputs (ADR-077) and Sentry upload decoupled from
  // vite build, the CSP build routes directly through Turbo so dist/ is reused.
  it("routes the CSP build through turbo with complete inputs (ADR-077)", () => {
    const step = getStep(
      getJob(RWE, "functional"),
      "Build rialto-web (the CSP suite runs against built output)"
    );
    expect(step).not.toBeNull();
    expect(step.run).toMatch(/pnpm\s+build\s+--filter[= ]+['"]?@mbe\/rialto-web['"]?\b/);
  });

  // Derived-set equality, not a hand-written list: a renamed or newly added
  // building job fails here instead of silently going uncached (#10689's
  // lesson). Match the build task in any spelling, never one invocation of it.
  it("covers every job in this workflow that builds, and no others", () => {
    const builders = Object.keys(RWE.jobs).filter((id) => BUILDS.test(jobRunText(getJob(RWE, id))));
    expect(builders.sort()).toEqual([...BUILDING_JOBS].sort());
  });
});
