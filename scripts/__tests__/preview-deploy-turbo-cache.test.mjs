/**
 * `preview-deploy.yml`'s `deploy-preview` job builds through turbo, with a cache.
 *
 * It was the last `pnpm build`-with-no-turbo-cache site after #10603
 * (`e2e.yml`), #10606 (`apps-visual.yml`, `e2e-screenshots.yml`) and
 * `rialto-web-e2e.yml`, and it was missed because its build was not spelled
 * `pnpm build` at all: `pnpm --filter "$PKG..." build` is pnpm's own recursive
 * runner, which never consults turbo. So the job compiled the app's whole
 * workspace closure from cold on every run, and no cache could have helped it
 * until the command went through turbo.
 *
 * Measured on CI over runs created 2026-11-30T00:00Z onward (7.93 days):
 * `Install and build` ran 253 times in `Deploy Preview (hospitality,
 * @mbe/hospitality)` at a median of 60s, 125 times in the marketing arm at
 * 35s and 91 times in the rialto-web arm at 44s — 49.7 runner-min a day.
 *
 * Measured locally on a 4-vCPU box (`pnpm build --filter "<pkg>..."`):
 *
 *   hospitality  61.0s cold → 40.1s with the app's own source changed
 *                (10 of 11 tasks replayed) → 1.0s with it unchanged
 *   marketing    36.3s cold → 17.9s (4 of 5 replayed)
 *   rialto-web   44.4s cold → 22.7s (6 of 7 replayed)
 *
 * Today's command, `pnpm --filter "@mbe/hospitality..." build`, measured 62.8s
 * on the same box — the same work as the cold turbo run, with nothing cached.
 *
 * Nothing about what gets deployed changes. turbo keys its cache on task
 * inputs and on the `VITE_*` / `PUBLIC_*` env the `build` task declares, so a
 * changed package — or a build carrying different `VITE_*` values — still
 * misses and still rebuilds; this step sets no such value, which is why the
 * entry `ci.yml` saves is the one it reads. And `turbo.json`'s `build`
 * declares `dist/**` as an output, so a replayed task still materialises the
 * bundle `wrangler deploy --no-bundle` uploads.
 *
 * Refs #10009.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getJob, getStep, jobRunText, loadWorkflow } from "../lib/workflow.mjs";

const PD = loadWorkflow("preview-deploy.yml");
const CI = loadWorkflow("ci.yml");
const JOB_ID = "deploy-preview";

/**
 * Any invocation that builds, in any spelling (#10689): `pnpm build --filter
 * X`, `--filter=X`, `pnpm --filter X build`, `pnpm turbo run build` and
 * `npx turbo run build` all match.
 */
const BUILDS = /\b(?:pnpm|npx|yarn|turbo)\b[^\n]*\bbuild\b/;

/** The root `build` script is `turbo run build`, so these spellings read the cache. */
const TURBO_ROUTED = /\b(?:pnpm build|(?:pnpm |npx )?turbo run build)\b/;

/**
 * pnpm's recursive runner: it runs each package's own `build` script directly
 * and never consults turbo, so a restored `.turbo/cache` cannot help it. This
 * is the shape the job carried, and the reason its cache was missing.
 */
const PNPM_RECURSIVE_BUILD = /pnpm\s+(?:-r|--recursive|--filter[= ]\S+)(?:\s+\S+)*\s+build\b/;

const indexOfStep = (job, name) => job.steps.findIndex((s) => (s.name ?? "") === name);

/** The pinned actions `ci.yml` uses, so the two files cannot drift apart. */
const ciTurboProxy = getStep(getJob(CI, "prepare"), "Cache for Turbo").uses;
const ciLocalCache = getStep(getJob(CI, "prepare"), "Restore turbo local cache");

const job = getJob(PD, JOB_ID);

describe("preview-deploy.yml builds through turbo, with a cache (#10009)", () => {
  it("starts turbo's remote cache proxy", () => {
    const step = getStep(job, "Cache for Turbo");
    expect(step).not.toBeNull();
    expect(step.uses).toBe(ciTurboProxy);
  });

  it("restores turbo's local cache on ci.yml's key", () => {
    const step = getStep(job, "Restore turbo local cache");
    expect(step).not.toBeNull();
    expect(step.uses).toBe(ciLocalCache.uses);
    expect(step.with.path).toBe(ciLocalCache.with.path);
    expect(step.with.key).toBe(ciLocalCache.with.key);
    // The prefix fallback is what lets a branch read the default branch's
    // entry: the exact key carries `github.sha`, which never matches here.
    expect(step.with["restore-keys"]).toBe(ciLocalCache.with["restore-keys"]);
    expect(step.with["restore-keys"]).toContain("-turbo-");
  });

  it("caches before the first build, not after", () => {
    const build = job.steps.findIndex((s) => BUILDS.test(s.run ?? ""));
    expect(build).toBeGreaterThan(-1);
    // `findIndex` returns -1 for a step that is not there, and -1 is less than
    // every index, so assert presence before order or an absent cache passes.
    for (const name of ["Cache for Turbo", "Restore turbo local cache"]) {
      expect(indexOfStep(job, name)).toBeGreaterThan(-1);
      expect(indexOfStep(job, name)).toBeLessThan(build);
    }
  });

  it("routes the build through turbo, never pnpm's recursive runner", () => {
    const text = jobRunText(job);
    expect(text).toMatch(TURBO_ROUTED);
    expect(text).not.toMatch(PNPM_RECURSIVE_BUILD);
  });

  it("sets no VITE_*/PUBLIC_* value on the build, so the cached entry is the one ci.yml saved", () => {
    const build = job.steps.find((s) => BUILDS.test(s.run ?? ""));
    const env = Object.keys(build.env ?? {});
    expect(env.filter((k) => k.startsWith("VITE_") || k.startsWith("PUBLIC_"))).toEqual([]);
  });

  it("keeps `dist/**` among the build task's turbo outputs, or a replay deploys nothing", () => {
    // `wrangler deploy --no-bundle` uploads what is on disk, so a cache hit
    // that restored no bundle would deploy a stale or empty preview.
    const turbo = JSON.parse(
      readFileSync(resolve(import.meta.dirname, "../../turbo.json"), "utf8")
    );
    expect(turbo.tasks.build.outputs).toContain("dist/**");
  });
});
