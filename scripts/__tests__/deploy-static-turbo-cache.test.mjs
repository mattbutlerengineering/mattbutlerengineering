/**
 * `deploy-static.yml` caches the closure it builds and keeps the served bundle off turbo.
 *
 * Its own surface, not an extension of `preview-deploy-turbo-cache.test.mjs`:
 * that file loads `preview-deploy.yml` and cannot see this workflow at all, so
 * a guard scoped to one workflow reads like a guard on the subject while
 * pinning nothing here.
 *
 * `preview-deploy-turbo-cache.test.mjs` named this workflow as deliberately
 * out of scope, at lines 197, 281 and 344 — three `pnpm build --filter=@mbe/<app>`
 * invocations on push to main, each compiling the app's whole workspace
 * closure from cold with no cache step in the file (`grep -c 'pnpm build'` 3,
 * `grep -c 'Restore turbo local cache'` 0). This file closes those three.
 *
 * Measured on CI over runs created 2026-11-30T00:00Z onward (8.17 days),
 * `branch=main`, per build step:
 *
 *   Deploy Hospitality  `Build hospitality`                    p50 57s, n=163
 *   Deploy Rialto Web   `pnpm build --filter=@mbe/rialto-web`  p50 43s, n=71
 *   Deploy Marketing    `pnpm build --filter=@mbe/marketing`   p50 31s, n=87
 *
 * 30.7 runner-min a day across the three.
 *
 * Measured locally on this box, cold against the split this file pins
 * (`pnpm build --filter "<pkg>^..."` replayed, then `pnpm --dir apps/<app>
 * build`), turbo cache emptied before each cold run:
 *
 *   hospitality  45.5s → 26.8s (0.6s closure replay + 26.2s app)
 *   rialto-web   29.1s → 16.7s (0.7s + 16.1s)
 *   marketing    23.1s → 11.9s (0.6s + 11.3s)
 *
 * The closure alone cost 18.5s / 14.3s / 12.4s cold and 0.57s / 0.66s / 0.63s
 * warm, so the replay is where the saving is.
 *
 * **The app's own build must stay off turbo**, which is why the filter is
 * `^...` and not `...`. `wrangler deploy` uploads `apps/<app>/dist` from disk
 * (`[assets] directory = "./dist"` in each `wrangler.toml`), and
 * `@mbe/<app>#build`'s turbo inputs cover neither `index.html` nor
 * `public/**`, which vite copies into `dist`. A replayed app task would
 * therefore deploy a bundle without the commit's change — to PRODUCTION here,
 * not to a preview. `preview-deploy.yml:139-154` and
 * `rialto-web-e2e.yml`'s CSP build record the same decision, and `e2e.yml:232`,
 * `apps-visual.yml:149` and `apps-visual.yml:316` all cache the closure with
 * `^...` while building the app itself separately.
 *
 * The closure IS safe to replay: turbo keys it on task inputs and on the
 * `VITE_*` / `PUBLIC_*` env the `build` task declares, so a changed package —
 * or a build carrying different `VITE_*` values — still misses and still
 * rebuilds. The three app builds here DO set `VITE_*`, which is exactly why
 * they must stay on `pnpm --dir`: those values belong to the served bundle,
 * and the closure step must carry none of them so all three jobs share one
 * cache entry.
 *
 * Still uncached elsewhere in the repo and out of scope here (verified by
 * `grep -c 'pnpm build'` against `grep -c 'Restore turbo local cache'` over
 * `.github/workflows/*.yml`): `lighthouse.yml:50`, `visual-noise-floor.yml:104`
 * (already `^...`, so cache-only), `acmm-regression.yml:85`,
 * `mutation-testing.yml:110` and `e2e-cross-branch-red.yml:28`. This file
 * makes no claim about any of them.
 *
 * Refs #10009.
 */
import { describe, it, expect } from "vitest";
import { getJob, getStep, jobRunText, loadWorkflow } from "../lib/workflow.mjs";

const DS = loadWorkflow("deploy-static.yml");
const CI = loadWorkflow("ci.yml");

/** Job id -> the app directory it builds and deploys. */
const ARMS = {
  "deploy-marketing": "marketing",
  "deploy-hospitality": "hospitality",
  "deploy-rialto-web": "rialto-web",
};

/**
 * Any invocation that builds, in any spelling (#10689): `pnpm build --filter
 * X`, `--filter=X`, `pnpm --filter X build`, `pnpm --dir X build`, `pnpm turbo
 * run build` and `npx turbo run build` all match.
 */
const BUILDS = /\b(?:pnpm|npx|yarn|turbo)\b[^\n]*\bbuild\b/;

/** The root `build` script is `turbo run build`, so these spellings read the cache. */
const TURBO_ROUTED = /\b(?:pnpm build|(?:pnpm |npx )?turbo run build)\b/;

/**
 * pnpm's recursive runner: it runs each package's own `build` script directly
 * and never consults turbo, so a restored `.turbo/cache` cannot help it. It
 * does not match `pnpm --dir <path> build`, which runs ONE package's script
 * and is what the app's own build must stay.
 */
const PNPM_RECURSIVE_BUILD = /pnpm\s+(?:-r|--recursive|--filter[= ]\S+)(?:\s+\S+)*\s+build\b/;

/** `pnpm --dir apps/<app> build` — one package's own script, never a turbo task. */
const appDirBuild = (app) => new RegExp(`pnpm\\s+--dir\\s+["']?apps/${app}["']?\\s+build\\b`);

const indexOfStep = (job, name) => job.steps.findIndex((s) => (s.name ?? "") === name);

/** The pinned actions `ci.yml` uses, so the files cannot drift apart. */
const ciTurboProxy = getStep(getJob(CI, "prepare"), "Cache for Turbo").uses;
const ciLocalCache = getStep(getJob(CI, "prepare"), "Restore turbo local cache");

/** Every `--filter` argument handed to a turbo-routed build in this job. */
const turboBuildFilters = (job) =>
  (jobRunText(job).match(/^[^\n]*\bpnpm build\b[^\n]*$/gm) ?? []).flatMap((line) =>
    [...line.matchAll(/--filter[= ]['"]?([^'"\s]+)/g)].map((m) => m[1])
  );

describe.each(Object.entries(ARMS))(
  "deploy-static.yml %s caches the closure it builds (#10009)",
  (jobId, app) => {
    const job = getJob(DS, jobId);

    it("starts turbo's remote cache proxy on ci.yml's pinned action", () => {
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
      // The prefix fallback is what lets this run read an earlier commit's
      // entry: the exact key carries `github.sha`, and these three jobs race
      // ci.yml's own run on the same push, so the sha-exact entry may not
      // exist yet when they restore.
      expect(step.with["restore-keys"]).toBe(ciLocalCache.with["restore-keys"]);
      expect(step.with["restore-keys"]).toContain("-turbo-");
    });

    it("caches before the first build, not after", () => {
      const build = job.steps.findIndex((s) => BUILDS.test(s.run ?? ""));
      expect(build).toBeGreaterThan(-1);
      // `findIndex` returns -1 for a step that is not there, and -1 is less
      // than every index, so assert presence before order or an absent cache
      // step passes this.
      for (const name of ["Cache for Turbo", "Restore turbo local cache"]) {
        expect(indexOfStep(job, name)).toBeGreaterThan(-1);
        expect(indexOfStep(job, name)).toBeLessThan(build);
      }
    });

    it("routes the closure through turbo, never pnpm's recursive runner", () => {
      const text = jobRunText(job);
      expect(text).toMatch(TURBO_ROUTED);
      expect(text).not.toMatch(PNPM_RECURSIVE_BUILD);
    });

    it("sets no VITE_*/PUBLIC_* value on a turbo-routed build, so the entry is shared", () => {
      const turboSteps = job.steps.filter((s) => TURBO_ROUTED.test(s.run ?? ""));
      expect(turboSteps.length).toBeGreaterThan(0);
      for (const step of turboSteps) {
        const env = Object.keys(step.env ?? {});
        expect(env.filter((k) => k.startsWith("VITE_") || k.startsWith("PUBLIC_"))).toEqual([]);
      }
    });

    it(`filters every turbo build to the closure with \`^...\`, never ${app} itself`, () => {
      const filters = turboBuildFilters(job);
      expect(filters.length).toBeGreaterThan(0);
      for (const f of filters) expect(f).toMatch(/\^\.\.\.$/);
    });

    it(`builds ${app} with \`pnpm --dir\`, which runs its own script`, () => {
      expect(jobRunText(job)).toMatch(appDirBuild(app));
    });

    it("builds the app after the closure it depends on", () => {
      const closure = job.steps.findIndex((s) => /\bpnpm build\b/.test(s.run ?? ""));
      const appStep = job.steps.findIndex((s) => appDirBuild(app).test(s.run ?? ""));
      expect(closure).toBeGreaterThan(-1);
      expect(appStep).toBeGreaterThan(-1);
      expect(closure).toBeLessThan(appStep);
    });

    it("keeps the app's build env on the app's own step", () => {
      // The `VITE_*` and `SENTRY_*` values drive the served bundle and its
      // source-map upload. Moving the build to `pnpm --dir` must carry them
      // with it: a bundle built without them ships an inert Sentry SDK, which
      // `Verify Sentry source maps uploaded` is the only thing that catches.
      const appStep = job.steps.find((s) => appDirBuild(app).test(s.run ?? ""));
      expect(appStep).toBeDefined();
      const env = Object.keys(appStep.env ?? {});
      expect(env.some((k) => k.startsWith("SENTRY_") || k.startsWith("VITE_"))).toBe(true);
    });

    it("deploys the app whose bundle it just built", () => {
      // A mismatch between the build's app and the wrangler config would
      // upload one app's `dist/` under another app's config.
      expect(jobRunText(job)).toMatch(new RegExp(`--config\\s+["']?apps/${app}/wrangler\\.toml`));
    });

    it("still verifies the source maps the replayed closure cannot have changed", () => {
      expect(getStep(job, "Verify Sentry source maps uploaded")).not.toBeNull();
    });
  }
);
