// #10009: `playwright.config.ts` is read by three callers with different
// isolation needs, so the worker count is per-caller rather than global.
//
// The `functional` job of `rialto-web-e2e.yml` runs 20 specs (227 tests)
// against ONE vite dev server that only SERVES a module graph — no database,
// no backend, no spec disk writes, no `storageState`. Because it is a single
// unsharded job, its runner minutes ARE its wall minutes, so the worker count
// is a direct lever there: the step measured p50 398s over 125 executions in
// the 7 days to 2026-12-07 (105.3 runner-min/day).
//
// The `visual` job runs the SAME config over `visual.spec.ts`, comparing
// screenshots pixel-for-pixel against a main-derived baseline. CPU contention
// between two workers on the box the dev server also runs on is baseline
// noise, so that job must stay on one worker.
//
// Three further configs spread this one and so would inherit the count:
// `playwright.csp.config.ts` (which runs in the SAME job as the functional
// step), `playwright.noise-floor.config.ts` and
// `playwright.ui-quality.config.ts`. Each pins `workers: 1` of its own, so the
// env variable has exactly one consumer however it is later set.
//
// Unlike `apps/hospitality`, this suite ALREADY declares `fullyParallel: true`
// — every test here is already asserted independent and schedulable, and one
// worker merely ran them serially. Raising the count honours that declaration
// instead of withdrawing a guarantee, which is why the safety pin below is
// that `fullyParallel` stays TRUE (the premise of the raise) rather than
// false.
//
// These cases are behavioural — they resolve the value the way the config
// does — because a text-grep guard lets a behaviour-destroying edit through
// (the #11257 review lesson, rule 273).
import { afterEach, describe, expect, it, vi } from "vitest";

import config, { resolveRialtoWebWorkers } from "./playwright.config.js";

const KEY = "RIALTO_WEB_E2E_WORKERS";

afterEach(() => {
  delete process.env[KEY];
  vi.unstubAllEnvs();
  vi.resetModules();
});

/**
 * Re-import the config with `RIALTO_WEB_E2E_WORKERS` set to `value`, so the
 * assertion sees what Playwright sees. `workers` is evaluated once at import,
 * so the module cache has to be dropped first — and for the same reason
 * `expect(config.workers).toBe(resolveRialtoWebWorkers())` would NOT catch an
 * unwired config: both sides would be the resolver.
 */
async function workersFromConfigWith(value: string | undefined) {
  vi.resetModules();
  vi.stubEnv(KEY, value as string);
  const mod = (await import("./playwright.config.js")) as { default: { workers?: number } };
  return mod.default.workers;
}

describe("rialto-web E2E worker count (#10009)", () => {
  it("defaults to one worker, so the visual job is unchanged by construction", () => {
    delete process.env[KEY];
    expect(resolveRialtoWebWorkers()).toBe(1);
  });

  it("uses the count the functional step sets", () => {
    process.env[KEY] = "2";
    expect(resolveRialtoWebWorkers()).toBe(2);
  });

  it("falls back to one worker on a value that is not a positive integer", () => {
    // A typo or an unexpanded `${{ }}` must not hand Playwright `NaN`, which
    // it reads as "use every core" — on a 4-vCPU runner that would
    // oversubscribe the box the vite dev server also runs on.
    for (const bad of ["", "0", "-2", "two", "2.5", " "]) {
      process.env[KEY] = bad;
      expect(resolveRialtoWebWorkers(), `value ${JSON.stringify(bad)}`).toBe(1);
    }
  });

  it("hands the resolved count to Playwright, not a literal", async () => {
    // The point of the whole change. Without this, reverting
    // `workers: resolveRialtoWebWorkers()` to `workers: 1` leaves every other
    // test here green — the resolver still exists, is still exported, is still
    // imported by this file, and still names the env var — while the saving
    // silently evaporates.
    expect(await workersFromConfigWith("2")).toBe(2);
    expect(await workersFromConfigWith("3")).toBe(3);
    expect(await workersFromConfigWith(undefined)).toBe(1);
    expect(await workersFromConfigWith("nonsense")).toBe(1);
  });

  it("caps the count at the runner's core budget", () => {
    // Nothing above 4 is reachable on `ubuntu-latest` for a public repo, and a
    // large value starves the vite dev server in the same container.
    process.env[KEY] = "64";
    expect(resolveRialtoWebWorkers()).toBe(4);
  });

  it("keeps every test independently schedulable, which is what more than one worker assumes", () => {
    // `fullyParallel: true` is the PREMISE of raising the count here: it is
    // what already declares each test independent of the others in its file.
    // Flipping it to false would silently re-introduce file-level batching
    // under a worker count chosen on the opposite assumption.
    expect(config.fullyParallel).toBe(true);
  });

  it.each([
    // Each of these spreads the base config, so each would INHERIT the
    // env-driven count unless it pins its own. The CSP suite runs in the same
    // job as the functional step, which sets the variable; the other two only
    // run from workflows that set nothing today, so their pins are
    // belt-and-braces against the variable ever being set more widely.
    ["./playwright.csp.config.js"],
    ["./playwright.noise-floor.config.js"],
    ["./playwright.ui-quality.config.js"],
  ])("keeps %s on one worker even when the functional step raises the count", async (specifier) => {
    vi.resetModules();
    vi.stubEnv(KEY, "2");
    const mod = (await import(specifier)) as { default: { workers?: number } };
    expect(mod.default.workers).toBe(1);
  });
});
