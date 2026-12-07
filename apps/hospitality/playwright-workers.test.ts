// #10009: `playwright.config.ts` is shared by two workflows with opposite
// isolation guarantees.
//
// `e2e.yml` runs it against a REAL backend — three shards on three runners,
// each with its own postgres, redis and services. Two workers there would put
// two specs in one database, mutating the same venue's reservations.
//
// `e2e-screenshots.yml` runs the SAME config with NO backend, unsharded, on
// ONE runner: its vite dev server answers `/api/v1/*` with ECONNREFUSED (95
// of them in run 47785241486), so the specs are `page.route`-mocked and share
// no database. There, `871 tests using 1 worker` cost 47.8 minutes serially,
// and because it is a single job its runner minutes ARE its wall minutes.
//
// So the worker count is per-workflow: default 1, raised only by the workflow
// that has no shared state. These cases are behavioural — they resolve the
// value the way the config does — because a text-grep guard lets a
// behaviour-destroying edit through (the #11257 review lesson).
import { afterEach, describe, expect, it, vi } from "vitest";

import config, { resolveE2eWorkers } from "./playwright.config.js";

const KEY = "HOSPITALITY_E2E_WORKERS";

afterEach(() => {
  delete process.env[KEY];
  vi.unstubAllEnvs();
  vi.resetModules();
});

/**
 * Re-import the config with `HOSPITALITY_E2E_WORKERS` set to `value`, so the
 * assertion sees what Playwright sees. `workers` is evaluated once at import,
 * so the module cache has to be dropped first — and for the same reason
 * `expect(config.workers).toBe(resolveE2eWorkers())` would NOT catch an
 * unwired config: both sides would be the resolver.
 */
async function workersFromConfigWith(value: string | undefined) {
  vi.resetModules();
  if (value === undefined) vi.stubEnv(KEY, undefined);
  else vi.stubEnv(KEY, value);
  const mod = (await import("./playwright.config.js")) as { default: { workers?: number } };
  return mod.default.workers;
}

describe("hospitality E2E worker count (#10009)", () => {
  it("defaults to one worker, so e2e.yml's real-backend shards are unchanged", () => {
    delete process.env[KEY];
    expect(resolveE2eWorkers()).toBe(1);
  });

  it("uses the workflow's count when it sets one", () => {
    process.env[KEY] = "2";
    expect(resolveE2eWorkers()).toBe(2);
  });

  it("falls back to one worker on a value that is not a positive integer", () => {
    // A typo or an unexpanded `${{ }}` must not hand Playwright `NaN`, which
    // it reads as "use every core" — on a 4-vCPU runner that would oversubscribe
    // the box the dev server also runs on.
    for (const bad of ["", "0", "-2", "two", "2.5", " "]) {
      process.env[KEY] = bad;
      expect(resolveE2eWorkers(), `value ${JSON.stringify(bad)}`).toBe(1);
    }
  });

  it("hands the resolved count to Playwright, not a literal", async () => {
    // The point of the whole change. Without this, reverting
    // `workers: resolveE2eWorkers()` to `workers: 1` leaves every other test
    // here green — the resolver still exists, is still exported, is still
    // imported by this file, and still names the env var — while the saving
    // silently evaporates. That is the #11257 lesson applied to the wiring
    // rather than to the resolver.
    expect(await workersFromConfigWith("2")).toBe(2);
    expect(await workersFromConfigWith("3")).toBe(3);
    expect(await workersFromConfigWith(undefined)).toBe(1);
    expect(await workersFromConfigWith("nonsense")).toBe(1);
  });

  it("keeps parallelism at file level, whatever the worker count", () => {
    // The whole safety argument for more than one worker is that tests inside
    // a spec still run serially in declaration order. `fullyParallel: true`
    // would withdraw that for every spec in the suite at once.
    expect(config.fullyParallel).toBe(false);
  });

  it("caps the count at the runner's core budget", () => {
    // Nothing above 4 is reachable on `ubuntu-latest` for a public repo, and a
    // large value starves the vite dev server in the same container.
    process.env[KEY] = "64";
    expect(resolveE2eWorkers()).toBe(4);
  });

  it("keeps the visual config on one worker even when the workflow raises the count", async () => {
    // playwright.visual.config.ts spreads the base config, so it would inherit
    // `HOSPITALITY_E2E_WORKERS` unless it pins `workers`. Two workers against
    // one `vite preview` is pixel-baseline noise (#11268, follow-up to #11260).
    vi.resetModules();
    vi.stubEnv(KEY, "2");
    const mod = (await import("./playwright.visual.config.js")) as {
      default: { workers?: number };
    };
    expect(mod.default.workers).toBe(1);
  });
});
