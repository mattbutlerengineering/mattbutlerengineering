import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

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
 * bounded, and still retried before the script fails. The apt phase is not run
 * at all: `install-deps` installs nine font packages plus libraries the
 * ubuntu-latest image already ships, and all three suites this script serves
 * compare no pixels (#11423's rule, premise pinned per app by
 * playwright-install-font-scope.test.mjs). Nothing is skipped: a library that
 * really is missing fails the test run, where it is diagnosable, instead of
 * this step waiting out a dead mirror.
 */
describe("e2e.yml Playwright installs go through the bounded retry script (#10091)", () => {
  it("has no bare `playwright install --with-deps` step", () => {
    expect(WORKFLOW).not.toMatch(/run:\s*npx playwright install --with-deps/);
  });

  it("installs through the retry script in every job that installs Playwright", () => {
    const calls = WORKFLOW.match(/bash scripts\/playwright-install-with-retry\.sh/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(3);
  });

  it("runs no apt phase, because none of the three suites compares a pixel", () => {
    expect(SCRIPT_CODE).not.toMatch(/install-deps/);
    expect(SCRIPT_CODE).not.toMatch(/apt-get/);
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

  it("installs headless-shell Chromium (--only-shell) rather than unused full Chrome (#12722)", () => {
    const installLines = SCRIPT_CODE.split("\n").filter((l) =>
      /npx playwright install chromium/.test(l)
    );
    expect(installLines.length).toBeGreaterThanOrEqual(2);
    for (const line of installLines) {
      expect(line).toMatch(/--only-shell\b/);
    }
  });

  it("fails the script when the browser download does not succeed", () => {
    // The browser is not optional: the suite cannot run without it.
    expect(SCRIPT_CODE).toMatch(/::error::/);
    expect(SCRIPT_CODE).toMatch(/exit 1/);
  });

  it("exits 0 once the browser is there, and never on `set -e`", () => {
    // `set -e` would make any future best-effort line fatal by default, which is
    // how the coupled step used to take the job down with it.
    expect(SCRIPT_CODE).toMatch(/exit 0/);
    expect(SCRIPT_CODE).not.toMatch(/set -e/);
  });
});

/**
 * The guards above are a text grep, and a grep cannot see behaviour: mutations
 * that destroy it leave every assertion above green — dropping the retry so a
 * single flaky download fails the job, and raising the download box so a stalled
 * CDN eats the job budget again. So the contract is exercised for real, with a
 * stub `npx` on PATH and the box scaled to 2s. No network and no browser
 * download: the stub records its calls and returns each case's codes. The stub
 * still answers `install-deps`, so a re-added apt phase shows up as a non-zero
 * `depsCalls` rather than as a silently unexercised branch.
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
    src.replace(/timeout -k 10 300/g, "timeout -k 2 2").replace(/^ {2}sleep 10$/m, "  sleep 0");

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
      shellOnlyCalls: calls.filter((c) => /^NPX playwright install chromium --only-shell$/.test(c))
        .length,
      depsCalls: calls.filter((c) => /install-deps/.test(c)).length,
      aptUpdates: calls.filter((c) => /^SUDO apt-get update/.test(c)).length,
    };
  };

  it("installs the browser once, touches no apt, and annotates nothing", () => {
    const r = run({});
    expect(r.status).toBe(0);
    expect(r.browserCalls).toBe(1);
    expect(r.shellOnlyCalls).toBe(1);
    expect(r.depsCalls).toBe(0);
    expect(r.aptUpdates).toBe(0);
    expect(r.out).not.toMatch(/::(warning|error)::/);
  });

  it("retries a flaky download and still succeeds without apt", () => {
    const r = run({ BROWSER_HANG: "1" });
    // Both attempts hit the 2s box, so the script fails — but it fails on the
    // browser, the only thing it now installs, and never on a library.
    expect(r.status).toBe(1);
    expect(r.browserCalls).toBe(2);
    expect(r.depsCalls).toBe(0);
  }, 30_000);

  it("fails the script when the browser download fails twice", () => {
    const r = run({ BROWSER_EXIT: "1" });
    expect(r.status).toBe(1);
    expect(r.browserCalls).toBe(2);
    expect(r.shellOnlyCalls).toBe(2);
    expect(r.depsCalls).toBe(0);
    expect(r.out).toMatch(/::error::/);
  }, 30_000);
});

describe("e2e.yml overlaps Hospitality browser installation with backend API startup (#12722)", () => {
  const job = getJob(loadWorkflow("e2e.yml"), "hospitality-e2e");
  const stepIndex = (name) => job.steps.findIndex((s) => s.name === name);

  it("starts backend services before installing Playwright so API boot overlaps browser download", () => {
    const startIdx = stepIndex("Start backend services");
    const installIdx = stepIndex("Install Playwright");
    expect(startIdx).toBeGreaterThan(-1);
    expect(installIdx).toBeGreaterThan(-1);
    expect(startIdx).toBeLessThan(installIdx);
  });

  it("checks DB-backed backend health after installing Playwright so a service crash still blocks tests", () => {
    const installIdx = stepIndex("Install Playwright");
    const healthIdx = stepIndex("Wait for backend health");
    expect(installIdx).toBeGreaterThan(-1);
    expect(healthIdx).toBeGreaterThan(-1);
    expect(installIdx).toBeLessThan(healthIdx);
  });

  it("retains Redis readiness, DB-backed health, bounded install retry, and Auth0 preflight before Run E2E tests", () => {
    const redisIdx = stepIndex("Wait for Redis");
    const installIdx = stepIndex("Install Playwright");
    const healthIdx = stepIndex("Wait for backend health");
    const authIdx = stepIndex("Auth0 seed-user preflight");
    const runIdx = stepIndex("Run E2E tests");

    for (const idx of [redisIdx, installIdx, healthIdx, authIdx, runIdx]) {
      expect(idx).toBeGreaterThan(-1);
    }

    expect(job.steps[installIdx].run).toContain("bash scripts/playwright-install-with-retry.sh");
    expect(job.steps[healthIdx].run).toContain("/api/v1/users/health");
    expect(job.steps[healthIdx].run).toContain("/api/v1/reservations/health");
    expect(redisIdx).toBeLessThan(healthIdx);
    expect(healthIdx).toBeLessThan(authIdx);
    expect(authIdx).toBeLessThan(runIdx);
  });
});
