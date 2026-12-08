import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
      const bound = line.match(/timeout -k \d+ (\d+) /);
      expect(bound).not.toBeNull();
      // A ceiling, not merely the presence of `timeout`: two attempts at 1700s
      // would outlast every caller's own `timeout-minutes` budget and so
      // re-create the unbounded behaviour this replaced.
      expect(Number(bound[1])).toBeLessThanOrEqual(300);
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

/**
 * The guards above are a text grep, and a grep cannot see behaviour: three
 * mutations that destroy it leave every assertion above green — `||` -> `&&` in
 * the apt payload, which deletes #10091's refreshed-index retry outright;
 * adding `exit 1` after the warning, which makes a missing library fatal; and
 * raising the download box. So the contract is exercised for real, with stub
 * `npx`/`sudo` on PATH and both boxes scaled to 2s. No network, no apt and no
 * browser download: the stubs record their calls and return each case's codes.
 */
// macOS ships no GNU `timeout`, so the script exits 127 on its first command
// there (#11280). It only runs on Linux runners, so skip on a Mac without
// coreutils. The platform check keeps Linux CI from ever skipping: a missing
// `timeout` there fails these tests.
const NO_TIMEOUT_ON_MAC =
  process.platform === "darwin" && spawnSync("timeout", ["--version"]).error !== undefined;
const describeBehaviour = describe.skipIf(NO_TIMEOUT_ON_MAC);

describeBehaviour("the Playwright install script's behaviour, exercised with stubs", () => {
  const scale = (src) =>
    src
      .replace(/timeout -k 10 300/g, "timeout -k 2 2")
      .replace(/timeout -k 10 120/g, "timeout -k 2 2")
      .replace(/^ {2}sleep 10$/m, "  sleep 0");

  const run = (env) => {
    const dir = mkdtempSync(join(tmpdir(), "pw-install-"));
    const log = join(dir, "calls.log");
    writeFileSync(
      join(dir, "npx"),
      [
        "#!/usr/bin/env bash",
        `echo "NPX $*" >> "${log}"`,
        'case "$*" in',
        '  *install-deps*) [ -n "${DEPS_HANG:-}" ] && sleep 30; exit "${DEPS_EXIT:-0}" ;;',
        '  *) [ -n "${BROWSER_HANG:-}" ] && sleep 30; exit "${BROWSER_EXIT:-0}" ;;',
        "esac",
        "",
      ].join("\n"),
      { mode: 0o755 }
    );
    writeFileSync(
      join(dir, "sudo"),
      [
        "#!/usr/bin/env bash",
        `echo "SUDO $*" >> "${log}"`,
        '[ -n "${APT_HANG:-}" ] && sleep 30',
        "exit 0",
        "",
      ].join("\n"),
      { mode: 0o755 }
    );
    const scriptPath = join(dir, "install.sh");
    writeFileSync(scriptPath, scale(SCRIPT), { mode: 0o755 });
    const started = Date.now();
    const r = spawnSync("bash", [scriptPath], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ...env },
    });
    const calls = existsSync(log)
      ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean)
      : [];
    return {
      status: r.status,
      out: `${r.stdout ?? ""}${r.stderr ?? ""}`,
      elapsedMs: Date.now() - started,
      browserCalls: calls.filter((c) => /^NPX playwright install chromium/.test(c)).length,
      depsCalls: calls.filter((c) => /install-deps/.test(c)).length,
      aptUpdates: calls.filter((c) => /^SUDO apt-get update/.test(c)).length,
    };
  };

  it("installs once and annotates nothing when both phases succeed", () => {
    const r = run({});
    expect(r.status).toBe(0);
    expect(r.browserCalls).toBe(1);
    expect(r.depsCalls).toBe(1);
    expect(r.aptUpdates).toBe(0);
    expect(r.out).not.toMatch(/::(warning|error)::/);
  });

  it("refreshes the apt index and retries when the libraries fail fast (#10091), then continues", () => {
    // apt exit 100, "unable to locate package" — #10091's own signature, and the
    // case that `||` -> `&&` in the payload silently deletes.
    const r = run({ DEPS_EXIT: "100" });
    expect(r.status).toBe(0);
    expect(r.depsCalls).toBe(2);
    expect(r.aptUpdates).toBe(1);
    expect(r.out).toMatch(/::warning::/);
    // The annotation must name the real cause, not a timeout that did not happen.
    expect(r.out).toMatch(/failed \(exit 100\)/);
    expect(r.out).not.toMatch(/did not finish inside/);
  }, 30_000);

  it("returns inside the box when apt hangs, and still exits 0", () => {
    const r = run({ DEPS_HANG: "1" });
    expect(r.status).toBe(0);
    expect(r.elapsedMs).toBeLessThan(15_000);
    expect(r.out).toMatch(/did not finish inside/);
  }, 30_000);

  it("bounds the index refresh too, because it sits inside the same box", () => {
    const r = run({ DEPS_EXIT: "100", APT_HANG: "1" });
    expect(r.status).toBe(0);
    expect(r.elapsedMs).toBeLessThan(15_000);
    expect(r.out).toMatch(/::warning::/);
  }, 30_000);

  it("fails the script when the browser download fails twice, before any apt work", () => {
    const r = run({ BROWSER_EXIT: "1" });
    expect(r.status).toBe(1);
    expect(r.browserCalls).toBe(2);
    expect(r.depsCalls).toBe(0);
    expect(r.out).toMatch(/::error::/);
  }, 30_000);
});
