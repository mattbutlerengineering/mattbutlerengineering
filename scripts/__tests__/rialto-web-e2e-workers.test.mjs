import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * #10009: `rialto-web-e2e.yml`'s `functional` job is a single unsharded job
 * whose `Run functional e2e tests` step measured p50 398s over 125 executions
 * in the 7 days to 2026-12-07 — 105.3 runner-min/day — running 20 specs
 * serially on one worker against a vite dev server it only reads from.
 *
 * Raising the count there is safe and raising it in the other two callers is
 * not, so the count arrives through `RIALTO_WEB_E2E_WORKERS` and the config
 * defaults to 1. The behavioural half of that contract (the resolver, the
 * fallbacks, the cap, and that the config consumes the resolved value rather
 * than a literal) is pinned by apps/rialto-web/playwright-workers.test.ts.
 * This file pins the workflow half: that the safe step sets the variable, and
 * that the two unsafe callers set NOTHING — not that they set 1, so there is
 * exactly one place to change the count.
 */
const WORKFLOW = readFileSync(
  new URL("../../.github/workflows/rialto-web-e2e.yml", import.meta.url),
  "utf8"
);

const ENV_KEY = "RIALTO_WEB_E2E_WORKERS";

/**
 * The workflow's two top-level jobs, split on the two-space job keys so each
 * assertion reads only its own job's steps. Splitting on the key rather than
 * parsing YAML keeps this test dependency-free, as its siblings are.
 */
function jobBody(name) {
  const start = WORKFLOW.indexOf(`\n  ${name}:\n`);
  expect(start, `job ${name} is missing`).toBeGreaterThan(-1);
  const rest = WORKFLOW.slice(start + 1);
  const next = rest.search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("rialto-web-e2e.yml worker counts (#10009)", () => {
  it("sets the count exactly once, in the functional job", () => {
    const occurrences = WORKFLOW.match(new RegExp(`${ENV_KEY}:`, "g")) ?? [];
    expect(occurrences).toHaveLength(1);
    expect(jobBody("functional")).toMatch(new RegExp(`${ENV_KEY}: "2"`));
  });

  it("keeps the visual job off the variable entirely", () => {
    // The visual job runs the same config over visual.spec.ts, comparing
    // screenshots against a main-derived baseline. It must inherit the
    // config's default of one worker, so it names the variable nowhere.
    expect(jobBody("visual")).not.toContain(ENV_KEY);
  });

  it("scopes the variable to the functional step, not the whole job", () => {
    // The CSP step shares the `functional` job and spreads the same base
    // config. A job-level `env:` would reach it; a step-level one does not.
    const functional = jobBody("functional");
    const envAt = functional.indexOf(ENV_KEY);
    const runsCsp = functional.indexOf("playwright.csp.config.ts");
    expect(envAt).toBeGreaterThan(-1);
    expect(runsCsp).toBeGreaterThan(-1);
    // The variable is declared inside the functional test step, which precedes
    // the CSP step; a job-level `env:` would instead sit above both, before
    // the first `- name:` step.
    expect(envAt).toBeGreaterThan(functional.indexOf("- name: Run functional e2e tests"));
    expect(envAt).toBeLessThan(runsCsp);
  });

  it("never passes --workers on the command line", () => {
    // A CLI `--workers` overrides the config, so it would silently defeat the
    // per-caller default and reach the CSP and visual runs too.
    expect(WORKFLOW).not.toMatch(/--workers\b/);
  });
});
