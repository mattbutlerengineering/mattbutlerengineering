import { describe, it, expect } from "vitest";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");

/**
 * `storybook-tests` is in `ci-gate`'s `needs`, so every second this job spends
 * is a second of push-to-`CI Gate` wall whenever it is the slowest leg.
 *
 * Downloading the browser and installing the OS libraries are two different
 * jobs with two different failure modes, and `playwright install --with-deps`
 * coupled them: the browser download needs no apt, but `--with-deps` runs
 * `apt-get` against the runner's mirrorlist, and a dead primary mirror hangs
 * it (#8678). Measured over the 188 `ci.yml` runs carrying this job
 * (2026-11-30T16:51Z..2026-12-05T09:36Z): the step is 19 s at the median and
 * 40 s at p90, but 13 runs spent 161-737 s in it — and those 13 runs are 11 of
 * the 13 on which this job set the critical path to `CI Gate`.
 *
 * So the browser, which the tests cannot run without, is downloaded on its own
 * and still retried once before the step fails; the libraries, which the
 * ubuntu-latest image already ships, are best-effort and time-boxed. Nothing is
 * skipped: a library that really is missing fails the test run below, where it
 * is diagnosable, instead of this step waiting out a dead mirror.
 */
describe("ci.yml storybook Playwright install does not wait out a dead apt mirror", () => {
  const step = getStep(getJob(CI, "storybook-tests"), "Install Playwright browsers");

  it("never couples the browser download to apt via --with-deps", () => {
    expect(step.run).not.toMatch(/playwright install --with-deps/);
  });

  it("downloads the browser on its own, with one retry, and fails if that retry fails", () => {
    // The pnpm prefix keeps this counting real invocations, not the retry's echo.
    const calls =
      step.run.match(/pnpm --dir packages\/rialto exec playwright install chromium/g) ?? [];
    expect(calls).toHaveLength(2);
    // The retry stands alone on its line — no `if`, no `||`, no `; then exit 0` —
    // so its non-zero exit fails the step under the runner's `bash -e`. Both
    // attempts stay bounded, so a stalled download cannot eat the job budget
    // either (#8678); only apt's bound changed.
    expect(step.run).toMatch(
      /^[ \t]*timeout -k \d+ \d+ pnpm --dir packages\/rialto exec playwright install chromium[ \t]*$/m
    );
    expect(step["continue-on-error"]).toBeUndefined();
  });

  it("time-boxes the OS-library install and warns instead of failing on it", () => {
    expect(step.run).toMatch(
      /timeout -k \d+ 120 pnpm --dir packages\/rialto exec playwright install-deps chromium/
    );
    expect(step.run).toMatch(/::warning::/);
  });

  it("still runs the storybook gate itself, unconditionally", () => {
    const gate = getStep(getJob(CI, "storybook-tests"), "Run Storybook browser tests");
    expect(gate.run).toMatch(/node scripts\/storybook-test-gate\.mjs/);
    expect(gate.if).toBeNull();
    expect(gate["continue-on-error"]).toBeUndefined();
  });

  it("runs the ADR-107 control-height matrix after the browser is installed", () => {
    const heights = getStep(getJob(CI, "storybook-tests"), "Control height matrix (ADR-107)");
    expect(heights.run).toMatch(/test:control-heights/);
    expect(heights.if).toBeNull();
  });
});
