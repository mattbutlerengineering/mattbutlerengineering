import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * #10009: `rialto-web-e2e.yml`'s `functional` job is a single unsharded job
 * whose `Run functional e2e tests` step measured p50 398s over 125 executions
 * in the 7 days to 2026-12-07 — 105.3 runner-min/day — running 20 specs
 * (227 tests) on one worker against a vite dev server it only reads from. Two
 * workers took its own head run to 208s. Because the job is alone on its
 * runner, that wall-time halving IS a runner-minute halving.
 *
 * The count is a `--workers=2` flag on that ONE `playwright test` invocation,
 * not a value in `apps/rialto-web/playwright.config.ts` and not a step `env:`.
 * A CLI flag binds to a single invocation, so three other callers of that
 * config keep its `workers: 1` by construction: the CSP step (which shares
 * this job), the `visual` job (which compares screenshots pixel-for-pixel
 * against a main-derived baseline), and the noise-floor / ui-quality configs
 * that spread it. Editing the config would additionally trip
 * `check-visual-tolerance-change.mjs`, which treats
 * `apps/rialto-web/playwright.config.*` as a whole-file tolerance surface and
 * fails any PR touching it without baseline snapshot updates.
 *
 * So the contract this file pins is: exactly one invocation carries the flag,
 * the other two carry none, and the config still declares one worker.
 */
const WORKFLOW = readFileSync(
  new URL("../../.github/workflows/rialto-web-e2e.yml", import.meta.url),
  "utf8"
);

const CONFIG = readFileSync(
  new URL("../../apps/rialto-web/playwright.config.ts", import.meta.url),
  "utf8"
);

/**
 * Every `playwright test` invocation in the workflow, one per line — and only
 * the lines the runner EXECUTES. The comment above the functional invocation
 * explains the flag and so names `playwright test` itself, which would
 * otherwise be counted as a fourth invocation and make the length probe below
 * pass for the wrong reason.
 */
const INVOCATIONS = WORKFLOW.split("\n")
  .filter((line) => !/^\s*#/.test(line))
  .filter((line) => /playwright test\b/.test(line));

describe("rialto-web-e2e.yml worker counts (#10009)", () => {
  it("finds all three playwright invocations (the probe itself works)", () => {
    // A rename that drops an invocation from this list would make every
    // assertion below pass vacuously.
    expect(INVOCATIONS).toHaveLength(3);
  });

  it("raises workers on the functional suite only", () => {
    const withWorkers = INVOCATIONS.filter((line) => /--workers[= ]/.test(line));
    expect(withWorkers).toHaveLength(1);
    const [functional] = withWorkers;
    expect(functional).toMatch(/--workers=2\b/);
    // It is the functional run: the spec list is the shell array the step
    // builds, and it uses the base config.
    expect(functional).toContain('"${specs[@]}"');
    expect(functional).toContain("apps/rialto-web/playwright.config.ts");
  });

  it("leaves the visual run on the config default", () => {
    // The visual job compares against a main-derived baseline; CPU contention
    // on the box the dev server runs on is pixel noise.
    const visual = INVOCATIONS.filter((line) => line.includes("visual.spec.ts"));
    expect(visual).toHaveLength(1);
    expect(visual[0]).not.toMatch(/--workers/);
  });

  it("leaves the CSP run on the config default, though it shares the functional job", () => {
    const csp = INVOCATIONS.filter((line) => line.includes("playwright.csp.config.ts"));
    expect(csp).toHaveLength(1);
    expect(csp[0]).not.toMatch(/--workers/);
  });

  it("keeps the config itself at one worker, so every other caller is unchanged", () => {
    // This is what makes the three assertions above sufficient: the default
    // the other callers inherit is 1, not an env-driven value.
    expect(CONFIG).toMatch(/^\s*workers:\s*1,\s*$/m);
  });

  it("keeps every test independently schedulable, which is what more than one worker assumes", () => {
    // `fullyParallel: true` is the PREMISE of raising the count: it is what
    // already declares each test independent of the others in its file.
    // Flipping it to false would re-introduce file-level batching under a
    // worker count chosen on the opposite assumption.
    expect(CONFIG).toMatch(/^\s*fullyParallel:\s*true,\s*$/m);
  });
});
