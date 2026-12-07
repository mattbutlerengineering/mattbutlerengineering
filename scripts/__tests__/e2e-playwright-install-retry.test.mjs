import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const WORKFLOW = read(".github/workflows/e2e.yml");
const SCRIPT = read("scripts/playwright-install-with-retry.sh");
// Only the executable lines. The header comment names `--with-deps` to explain
// why the script no longer runs it, so a guard read over the whole file would be
// satisfied — or broken — by prose instead of by what the runner executes.
const SCRIPT_CODE = SCRIPT.split("\n")
  .filter((line) => !/^\s*#/.test(line))
  .join("\n");

/**
 * Hospitality E2E shard 3 failed with no test run: `playwright install --with-deps`
 * exited 100 because the runner's apt index could not locate the font packages
 * (#10091). Shards on other hosts installed fine, so the failure is per-host and
 * a refreshed index plus one retry recovers it. Every e2e.yml install goes
 * through scripts/playwright-install-with-retry.sh.
 *
 * Downloading the browser and installing the OS libraries are two different jobs
 * with two different failure modes, and `--with-deps` coupled them: the download
 * needs no apt, but a dead apt mirror hangs the install with no bound at all, so
 * the whole step runs to the job's 30-minute timeout. Measured over the 414
 * e2e.yml runs in the 7 days to 2026-12-07 this step is 19 s at the median (p75
 * 24 s, p90 33 s) but one execution reached 284 s. ci.yml's storybook install
 * took the same split on 2026-12-05 (#10949): its mean fell 45.8 s -> 22.1 s and
 * its max 421 s -> 36 s over 40 then 38 executions, with the median unmoved at
 * 19 -> 20 s.
 *
 * So the browser, which the tests cannot run without, is downloaded on its own,
 * bounded, and still retried before the script fails; the libraries keep
 * #10091's refreshed-index retry but the whole apt phase is time-boxed and
 * best-effort. Nothing is skipped: a library that really is missing fails the
 * test run, where it is diagnosable, instead of this step waiting out a dead
 * mirror.
 */
describe("e2e.yml Playwright installs retry with a fresh apt index (#10091)", () => {
  it("has no bare `playwright install --with-deps` step", () => {
    expect(WORKFLOW).not.toMatch(/run:\s*npx playwright install --with-deps/);
  });

  it("installs through the retry script in every job that installs Playwright", () => {
    const calls = WORKFLOW.match(/bash scripts\/playwright-install-with-retry\.sh/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(3);
  });

  it("refreshes the apt index before retrying the OS libraries", () => {
    expect(SCRIPT_CODE).toMatch(/apt-get update/);
  });
});

describe("the Playwright install script does not wait out a dead apt mirror", () => {
  it("never couples the browser download to apt via --with-deps", () => {
    expect(SCRIPT_CODE).not.toMatch(/playwright install --with-deps/);
  });

  it("downloads the browser on its own, bounded, and retries it", () => {
    const calls = SCRIPT_CODE.match(/npx playwright install chromium/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
    // Every browser-download invocation is bounded, so a stalled CDN cannot eat
    // the job budget either.
    for (const line of SCRIPT_CODE.split("\n").filter((l) =>
      /npx playwright install chromium/.test(l)
    )) {
      expect(line).toMatch(/timeout -k \d+ \d+ /);
    }
  });

  it("fails the script when the browser download does not succeed", () => {
    // The browser is not optional: the suite cannot run without it.
    expect(SCRIPT_CODE).toMatch(/::error::/);
    expect(SCRIPT_CODE).toMatch(/exit 1/);
  });

  it("time-boxes the WHOLE apt phase, retry included, and warns instead of failing", () => {
    // One bound covering both attempts and the index refresh — two separately
    // bounded attempts would still add up past the tail this fixes.
    const depsBound = SCRIPT_CODE.match(/timeout -k \d+ (\d+) [^\n]*install-deps/);
    expect(depsBound).not.toBeNull();
    expect(Number(depsBound[1])).toBeLessThanOrEqual(120);
    expect(SCRIPT_CODE).toMatch(/::warning::/);
    // install-deps must be reached through exactly one timeout, i.e. the retry
    // lives inside that bound rather than beside it.
    const depsTimeouts = SCRIPT_CODE.match(/timeout -k \d+ \d+ [^\n]*install-deps/g) ?? [];
    expect(depsTimeouts).toHaveLength(1);
    const depsCalls = SCRIPT_CODE.match(/playwright install-deps chromium/g) ?? [];
    expect(depsCalls.length).toBeGreaterThanOrEqual(2);
  });

  it("still exits 0 when only the OS libraries were skipped", () => {
    expect(SCRIPT_CODE).toMatch(/exit 0/);
    expect(SCRIPT_CODE).not.toMatch(/set -e/);
  });
});
