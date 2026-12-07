/**
 * `preview-deploy.yml` caches the closure it builds and keeps the served bundle off turbo.
 *
 * It was the last PULL-REQUEST-triggered `pnpm build` site without the turbo
 * cache, after #10603 (`e2e.yml`), #10606 (`apps-visual.yml`,
 * `e2e-screenshots.yml`) and `rialto-web-e2e.yml` — not the last site in the
 * repo. Still uncached on other triggers, and deliberately out of scope here:
 * `deploy-static.yml` (lines 197, 281 and 344, push to main, and the same
 * served-artifact hazard as below applies to all three), `lighthouse.yml`,
 * `visual-noise-floor.yml`, `acmm-regression.yml`, `mutation-testing.yml` and
 * `e2e-cross-branch-red.yml`.
 *
 * This one was missed because its build was not spelled `pnpm build` at all:
 * `pnpm --filter "$PKG..." build` is pnpm's own recursive runner, which never
 * consults turbo. So the job compiled the app's whole workspace closure from
 * cold on every run, and no cache could have helped it until the closure went
 * through turbo.
 *
 * Measured on CI over runs created 2026-11-30T00:00Z onward (7.93 days):
 * `Install and build` ran 253 times in `Deploy Preview (hospitality,
 * @mbe/hospitality)` at a median of 60s, 125 times in the marketing arm at
 * 35s and 91 times in the rialto-web arm at 44s — 49.7 runner-min a day.
 *
 * Measured locally on a 4-vCPU box, cold against the split this file pins
 * (`pnpm build --filter "<pkg>^..."` replayed, then `pnpm --dir apps/<app>
 * build`):
 *
 *   hospitality  61.0s → 37.8s (0.8s closure replay + 37.0s app)
 *   marketing    36.3s → 16.4s (0.9s + 15.5s)
 *   rialto-web   44.4s → 23.6s (0.9s + 22.7s)
 *
 * Today's command, `pnpm --filter "@mbe/hospitality..." build`, measured 62.8s
 * on the same box — the same work as the cold turbo run, with nothing cached.
 *
 * **The app's own build must stay off turbo**, which is why the filter is
 * `^...` and not `...`. `wrangler deploy --no-bundle` uploads `apps/<app>/dist`
 * from disk, and `@mbe/<app>#build`'s turbo inputs do NOT include `index.html`
 * or `public/**` (root `turbo.json` declares `src/**`, `package.json`,
 * `tsconfig*.json`, `vite.config*.ts`, `prisma/schema.prisma`; the three
 * per-app `turbo.json` files add only `scripts/**` and two `$TURBO_ROOT$`
 * paths). vite copies both into `dist`, so a replayed app task would deploy a
 * bundle without the PR's change — a PR touching only
 * `apps/marketing/public/sitemap.xml` or an `index.html` `<link>` would hash
 * identically and serve an older preview. `rialto-web-e2e.yml`'s CSP build
 * records the same decision for the same reason, and `e2e.yml:232`,
 * `apps-visual.yml:149` and `apps-visual.yml:316` all cache the closure with
 * `^...` while building the app itself separately. This file pins that split so
 * a later "simplification" to `...` cannot land.
 *
 * The closure IS safe to replay: turbo keys it on task inputs and on the
 * `VITE_*` / `PUBLIC_*` env the `build` task declares, so a changed package —
 * or a build carrying different `VITE_*` values — still misses and still
 * rebuilds, and this job sets no such value.
 *
 * Refs #10009.
 */
import { describe, it, expect } from "vitest";
import { getJob, getStep, jobRunText, loadWorkflow } from "../lib/workflow.mjs";

const PD = loadWorkflow("preview-deploy.yml");
const CI = loadWorkflow("ci.yml");
const JOB_ID = "deploy-preview";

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
 * and never consults turbo, so a restored `.turbo/cache` cannot help it. This
 * is the shape the job carried, and the reason its cache was missing. It does
 * not match `pnpm --dir <path> build`, which runs ONE package's script and is
 * what the app's own build must stay.
 */
const PNPM_RECURSIVE_BUILD = /pnpm\s+(?:-r|--recursive|--filter[= ]\S+)(?:\s+\S+)*\s+build\b/;

/** `pnpm --dir apps/<app> build` — one package's own script, never a turbo task. */
const PNPM_DIR_APP_BUILD = /pnpm\s+--dir\s+["']?apps\/\S*?["']?\s+build\b/;

const indexOfStep = (job, name) => job.steps.findIndex((s) => (s.name ?? "") === name);

/** The pinned actions `ci.yml` uses, so the two files cannot drift apart. */
const ciTurboProxy = getStep(getJob(CI, "prepare"), "Cache for Turbo").uses;
const ciLocalCache = getStep(getJob(CI, "prepare"), "Restore turbo local cache");

const job = getJob(PD, JOB_ID);

/** Every `--filter` argument handed to a turbo-routed build in this job. */
const turboBuildFilters = () =>
  (jobRunText(job).match(/^[^\n]*\bpnpm build\b[^\n]*$/gm) ?? []).flatMap((line) =>
    [...line.matchAll(/--filter[= ]['"]?([^'"\s]+)/g)].map((m) => m[1])
  );

describe("preview-deploy.yml caches the closure it builds (#10009)", () => {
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

  it("routes the closure through turbo, never pnpm's recursive runner", () => {
    const text = jobRunText(job);
    expect(text).toMatch(TURBO_ROUTED);
    expect(text).not.toMatch(PNPM_RECURSIVE_BUILD);
  });

  it("sets no VITE_*/PUBLIC_* value on any build, so the cached entry is a shared one", () => {
    for (const step of job.steps.filter((s) => BUILDS.test(s.run ?? ""))) {
      const env = Object.keys(step.env ?? {});
      expect(env.filter((k) => k.startsWith("VITE_") || k.startsWith("PUBLIC_"))).toEqual([]);
    }
  });
});

describe("preview-deploy.yml keeps the served bundle off turbo (#10009)", () => {
  // `wrangler deploy --no-bundle` uploads `apps/<app>/dist` from disk, and the
  // app's turbo inputs cover neither `index.html` nor `public/**`, so a
  // replayed app task would deploy a bundle without the PR's change. Same
  // decision as `rialto-web-e2e.yml`'s CSP build.
  it("filters every turbo build to the closure with `^...`, never the app itself", () => {
    const filters = turboBuildFilters();
    expect(filters.length).toBeGreaterThan(0);
    for (const f of filters) expect(f).toMatch(/\^\.\.\.$/);
  });

  it("builds the app with `pnpm --dir`, which runs its own script", () => {
    const text = jobRunText(job);
    expect(text).toMatch(PNPM_DIR_APP_BUILD);
  });

  it("builds the app after the closure it depends on", () => {
    const closure = job.steps.findIndex((s) => /\bpnpm build\b/.test(s.run ?? ""));
    const app = job.steps.findIndex((s) => PNPM_DIR_APP_BUILD.test(s.run ?? ""));
    expect(closure).toBeGreaterThan(-1);
    expect(app).toBeGreaterThan(-1);
    expect(closure).toBeLessThan(app);
  });

  it("deploys the app whose bundle it just built", () => {
    // A mismatch between `matrix.app` here and in the wrangler step would
    // upload one app's `dist/` under another app's config.
    const text = jobRunText(job);
    expect(text).toMatch(/pnpm\s+--dir\s+["']?apps\/\$\{?APP\}?["']?\s+build/);
    expect(text).toMatch(/--config\s+["']?apps\/\$\{APP\}\/wrangler\.toml/);
  });
});
