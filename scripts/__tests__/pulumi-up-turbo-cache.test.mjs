/**
 * `pulumi-up.yml` caches the closure it builds and keeps the deployed bundle off turbo.
 *
 * Its own surface, not an extension of `deploy-static-turbo-cache.test.mjs`:
 * that file loads `deploy-static.yml` and cannot see this workflow at all, and
 * `pulumi-up-gen-closure.test.mjs` pins only the push-trigger paths, not how
 * the build runs.
 *
 * `deploy-static-turbo-cache.test.mjs` listed the five remaining uncached app
 * builds and made no claim about this one, because the earlier survey binned
 * `pulumi-up.yml:58` with the cheap `@mbe/cli` builds in scheduled workflows.
 * It is not cheap: it is the highest-cadence uncached build site in the repo.
 * Measured over the 8.00 days to 2026-12-08T07:10Z, full population (no
 * sampling), `Build gen app (Pulumi uploads assets from dist/)`:
 *
 *   p50 37s, p25 34s, p75 47s, p90 48s, min 27s, max 52s, mean 39.4s, n=266
 *   295 runs listed (236 success, 58 cancelled, 1 startup_failure), 36.9/day;
 *   the step itself executes 33.25 times a day — 21.9 runner-min a day.
 *
 * The whole `Deploy Infrastructure` job is 65.1 runner-min a day (p50 115s,
 * n=290), so this one step is a third of it. The cadence comes from the
 * `workflow_run` trigger: every successful `Deploy Static Sites` run on main
 * starts one, on top of the path-filtered push trigger.
 *
 * Measured locally on this box, turbo cache emptied before each cold run:
 *
 *   `pnpm build --filter=@mbe/gen` (today's step)   39.3s cold, 8 tasks, 0 cached
 *   `pnpm build --filter '@mbe/gen^...'`            21.2s cold -> 0.1s replayed
 *                                                   (7 tasks, FULL TURBO)
 *   `pnpm --dir apps/gen build`                     20s
 *
 * So the split costs 20.1s warm against 39.3s today, and the replay is where
 * the saving is. The two cache steps cost p50 1s + 2s in `ci.yml` (n=328 each
 * over the 3 days to 2026-12-08), which the replay pays for many times over.
 *
 * **The app's own build must stay off turbo**, which is why the filter is
 * `^...` and not `...`. `infrastructure/pulumi/index.ts:398` uploads
 * `../../apps/gen/dist` as the Worker's assets, and `@mbe/gen#build`'s turbo
 * inputs (`src/**`, `package.json`, `tsconfig*.json`, `vite.config*.ts`) cover
 * neither `apps/gen/index.html` nor `apps/gen/public/**`, which vite copies
 * into `dist`. A replayed app task would therefore deploy a bundle without the
 * commit's change — to PRODUCTION, not to a preview. `deploy-static.yml`'s
 * three arms, `preview-deploy.yml`, `rialto-web-e2e.yml`, `e2e.yml` and
 * `apps-visual.yml` all record the same split.
 *
 * The closure IS safe to replay: turbo keys it on task inputs and on the
 * `VITE_*` / `PUBLIC_*` env the `build` task declares, so a changed package —
 * or a build carrying different `VITE_*` values — still misses and still
 * rebuilds. This step DOES set five `VITE_*` values, which is exactly why they
 * must travel with the app's own `pnpm --dir` build: they belong to the served
 * bundle, and the closure step must carry none of them so its entry is the
 * same one `ci.yml` and `deploy-static.yml` already produced.
 *
 * Still uncached elsewhere and out of scope here: `lighthouse.yml:50`,
 * `visual-noise-floor.yml:104` (already `^...`, so cache-only),
 * `acmm-regression.yml:85`, `mutation-testing.yml:110` and
 * `e2e-cross-branch-red.yml:28` (measured 2.07 runs/day, `Build gh-client`
 * p50 2s, so it is genuinely cheap). `pulumi-preview.yml` builds gen uncached
 * too and stays that way here: it is `workflow_dispatch`-only, so its cadence
 * is whatever a human asks for. This file makes no claim about any of them.
 *
 * Refs #10009.
 */
import { describe, it, expect } from "vitest";
import { getJob, getStep, jobRunText, loadWorkflow } from "../lib/workflow.mjs";

const PU = loadWorkflow("pulumi-up.yml");
const CI = loadWorkflow("ci.yml");

const job = getJob(PU, "deploy");

/**
 * Any invocation that builds, in any spelling (#10689): `pnpm build --filter
 * X`, `--filter=X`, `pnpm --filter X build`, `pnpm --dir X build`, `pnpm turbo
 * run build` and `npx turbo run build` all match.
 */
const BUILDS = /\b(?:pnpm|npx|yarn|turbo)\b[^\n]*\bbuild\b/;

/** The root `build` script is `turbo run build`, so these spellings read the cache. */
const TURBO_ROUTED = /\b(?:pnpm (?:run )?build|turbo (?:run )?build)\b/;

/**
 * pnpm's recursive runner: it runs each package's own `build` script directly
 * and never consults turbo, so a restored `.turbo/cache` cannot help it. It
 * does not match `pnpm --dir <path> build`, which runs ONE package's script
 * and is what the app's own build must stay.
 */
const PNPM_RECURSIVE_BUILD = /pnpm\s+(?:-r|--recursive|--filter[= ]\S+)(?:\s+\S+)*\s+build\b/;

/** `pnpm --dir apps/gen build` — gen's own script, never a turbo task. */
const GEN_DIR_BUILD = /pnpm\s+--dir\s+["']?apps\/gen["']?\s+build\b/;

const indexOfStep = (name) => job.steps.findIndex((s) => (s.name ?? "") === name);

/** The pinned actions `ci.yml` uses, so the files cannot drift apart. */
const ciTurboProxy = getStep(getJob(CI, "prepare"), "Cache for Turbo").uses;
const ciLocalCache = getStep(getJob(CI, "prepare"), "Restore turbo local cache");

/**
 * Turbo-routed build commands that could build an app itself: those with no
 * `--filter`, or with any filter not ending in `^...` (#11425). Judged per
 * command, so a filtered build cannot vouch for an unfiltered one beside it.
 */
const unclosedTurboBuilds = (steps) =>
  steps
    .flatMap((step) => (step.run ?? "").replace(/\\\n/g, " ").split(/\n|&&|\|\||;/))
    .filter((command) => TURBO_ROUTED.test(command))
    .filter((command) => {
      const filters = [...command.matchAll(/--filter[= ]+['"]?([^'"\s]+)/g)].map((m) => m[1]);
      return filters.length === 0 || !filters.every((f) => f.endsWith("^..."));
    });

describe("pulumi-up.yml caches the closure it builds (#10009)", () => {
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
    // entry. The exact key carries `github.sha`; on the `workflow_run` arm
    // that sha is the one `deploy-static.yml` just saved an entry for, but on
    // the push arm and on `workflow_dispatch` no sha-exact entry need exist.
    expect(step.with["restore-keys"]).toBe(ciLocalCache.with["restore-keys"]);
    expect(step.with["restore-keys"]).toContain("-turbo-");
  });

  it("caches before the first build, not after", () => {
    const build = job.steps.findIndex((s) => BUILDS.test(s.run ?? ""));
    expect(build).toBeGreaterThan(-1);
    // `findIndex` returns -1 for a step that is not there, and -1 is less than
    // every index, so assert presence before order or an absent cache step
    // passes this.
    for (const name of ["Cache for Turbo", "Restore turbo local cache"]) {
      expect(indexOfStep(name)).toBeGreaterThan(-1);
      expect(indexOfStep(name)).toBeLessThan(build);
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

  it("filters every turbo build to the closure with `^...`, never gen itself", () => {
    expect(job.steps.some((step) => TURBO_ROUTED.test(step.run ?? ""))).toBe(true);
    expect(unclosedTurboBuilds(job.steps)).toEqual([]);
  });

  it.each([
    "pnpm build",
    "pnpm run build",
    "pnpm turbo run build --filter=@mbe/gen",
    "npx turbo run build",
    "turbo build --filter=@mbe/gen",
    "pnpm build --filter '@mbe/gen^...' --filter=@mbe/gen",
    "pnpm build --filter '@mbe/gen^...' && pnpm build",
    "pnpm build --filter '@mbe/gen^...'\npnpm turbo run build",
  ])("rejects the turbo build %j (#11425)", (run) => {
    expect(unclosedTurboBuilds([{ run }])).not.toEqual([]);
  });

  it.each([
    "pnpm build --filter '@mbe/gen^...'",
    "pnpm turbo run build --filter=@mbe/gen^...",
    "pnpm build \\\n  --filter '@mbe/gen^...'",
    "pnpm --dir apps/gen build",
  ])("accepts %j", (run) => {
    expect(unclosedTurboBuilds([{ run }])).toEqual([]);
  });

  it("builds gen with `pnpm --dir`, which runs its own script", () => {
    expect(jobRunText(job)).toMatch(GEN_DIR_BUILD);
  });

  it("builds gen after the closure it depends on", () => {
    const closure = job.steps.findIndex((s) => /\bpnpm build\b/.test(s.run ?? ""));
    const appStep = job.steps.findIndex((s) => GEN_DIR_BUILD.test(s.run ?? ""));
    expect(closure).toBeGreaterThan(-1);
    expect(appStep).toBeGreaterThan(-1);
    expect(closure).toBeLessThan(appStep);
  });

  it("keeps gen's build env on gen's own step", () => {
    // These five `VITE_*` values drive the deployed bundle's Auth0 and API
    // wiring. Moving the build to `pnpm --dir` must carry them with it: a
    // bundle built without them cannot authenticate against production.
    const appStep = job.steps.find((s) => GEN_DIR_BUILD.test(s.run ?? ""));
    expect(appStep).toBeDefined();
    expect(
      Object.keys(appStep.env ?? {})
        .filter((k) => k.startsWith("VITE_"))
        .sort()
    ).toEqual([
      "VITE_API_URL",
      "VITE_AUTH_AUDIENCE",
      "VITE_AUTH_AUTHORITY",
      "VITE_AUTH_CLIENT_ID",
      "VITE_AUTH_REDIRECT_URI",
    ]);
  });

  it("builds gen before Pulumi uploads apps/gen/dist", () => {
    // Pulumi reads the directory off disk (`infrastructure/pulumi/index.ts`),
    // so a build after `Pulumi Up` would upload the previous run's bundle.
    const appStep = job.steps.findIndex((s) => GEN_DIR_BUILD.test(s.run ?? ""));
    const up = indexOfStep("Pulumi Up");
    expect(appStep).toBeGreaterThan(-1);
    expect(up).toBeGreaterThan(-1);
    expect(appStep).toBeLessThan(up);
  });
});
