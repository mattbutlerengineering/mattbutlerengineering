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
import { afterEach, describe, expect, it } from "vitest";

import config, { resolveE2eWorkers } from "./playwright.config.js";

const KEY = "HOSPITALITY_E2E_WORKERS";

afterEach(() => {
  delete process.env[KEY];
});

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
});
