/**
 * #12715: `e2e-screenshots.yml` serialized Playwright browser + font
 * provisioning (`playwright install --with-deps`) and the Hospitality Turbo
 * build (`pnpm build`). Neither depends on the other once `pnpm install` and
 * the Turbo cache restore have run, so running them concurrently and joining
 * both exit codes removes the shorter of the two from the critical path while
 * keeping both blocking (including font deps, `tsc -b`, bounded retry, and
 * Playwright's `VITE_*` preview build).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const WORKFLOW = loadWorkflow("e2e-screenshots.yml");
const JOB = getJob(WORKFLOW, "screenshots");
const STEP_NAME = "Build hospitality and install Playwright";

describe("e2e-screenshots.yml overlaps browser provisioning with the Hospitality build (#12715)", () => {
  const stepIndex = (name) => JOB.steps.findIndex((s) => s.name === name);

  it("runs browser provisioning and the Hospitality build in one overlapped step after Turbo cache restore", () => {
    const cacheIdx = stepIndex("Cache for Turbo");
    const restoreIdx = stepIndex("Restore turbo local cache");
    const buildInstallIdx = stepIndex(STEP_NAME);
    const runIdx = stepIndex("Run E2E tests");

    expect(cacheIdx).toBeGreaterThan(-1);
    expect(restoreIdx).toBeGreaterThan(-1);
    expect(buildInstallIdx).toBeGreaterThan(-1);
    expect(runIdx).toBeGreaterThan(-1);
    expect(cacheIdx).toBeLessThan(buildInstallIdx);
    expect(restoreIdx).toBeLessThan(buildInstallIdx);
    expect(buildInstallIdx).toBeLessThan(runIdx);

    // No separate serialized browser install step remains.
    expect(getStep(JOB, "Install Playwright browsers")).toBeNull();
  });

  it("keeps --with-deps font dependencies, bounded retry, and the Hospitality build in the overlapped step", () => {
    const step = getStep(JOB, STEP_NAME);
    expect(step).not.toBeNull();
    const run = step.run ?? "";

    const installLines = run
      .split("\n")
      .filter((line) => !/^\s*#/.test(line) && /playwright install\b/.test(line));
    expect(installLines.length).toBeGreaterThanOrEqual(2);
    for (const line of installLines) {
      expect(line).toMatch(/--with-deps\b/);
      expect(line).toMatch(/\bchromium\b/);
      const bound = line.match(/timeout -k \d+ (\d+) /);
      expect(bound).not.toBeNull();
      expect(Number(bound[1])).toBeLessThanOrEqual(300);
    }

    expect(run).toMatch(/pnpm build --filter/);
    expect(run).toMatch(/\bwait\b/);
  });

  it("preserves Playwright's VITE_* preview build on the test step", () => {
    const runStep = getStep(JOB, "Run E2E tests");
    expect(runStep.env.HOSPITALITY_E2E_PREVIEW).toBe("1");
    expect(runStep.env.VITE_AUTH_AUTHORITY).toBeDefined();
    expect(runStep.env.VITE_AUTH_CLIENT_ID).toBeDefined();
    expect(runStep.env.VITE_API_URL).toBeDefined();
  });
});

describe("overlapped provisioning + build step behaviour, exercised with stubs (#12715)", () => {
  const runOverlappedStep = (env = {}) => {
    const step = getStep(JOB, STEP_NAME);
    expect(step, `missing step "${STEP_NAME}"`).not.toBeNull();

    const dir = mkdtempSync(join(tmpdir(), "e2e-screenshots-overlap-"));
    const log = join(dir, "events.log");
    const countFile = join(dir, "install-attempts");
    const browserStarted = join(dir, "browser-started");

    // Stub `timeout` so the test runs identically on macOS (no GNU timeout) and Linux.
    writeFileSync(
      join(dir, "timeout"),
      [
        "#!/usr/bin/env bash",
        "# strip `-k <kill> <duration>` and exec the wrapped command",
        'if [ "$1" = "-k" ]; then shift 3; else shift 1; fi',
        'exec "$@"',
        "",
      ].join("\n"),
      { mode: 0o755 }
    );

    // Stub `sleep` so retries complete immediately.
    writeFileSync(join(dir, "sleep"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });

    // Stub `pnpm` to track overlap, build failures, and browser-install retries.
    writeFileSync(
      join(dir, "pnpm"),
      [
        "#!/usr/bin/env bash",
        'case "$*" in',
        "  *playwright\\ install*)",
        `    attempt=0; [ -f "${countFile}" ] && attempt=$(cat "${countFile}")`,
        "    attempt=$((attempt + 1))",
        `    echo "$attempt" > "${countFile}"`,
        `    echo "browser-start-$attempt" >> "${log}"`,
        `    touch "${browserStarted}"`,
        '    if [ "${INSTALL_FAIL_COUNT:-0}" -ge "$attempt" ]; then',
        `      echo "browser-fail-$attempt" >> "${log}"`,
        "      exit 1",
        "    fi",
        `    echo "browser-end-$attempt" >> "${log}"`,
        "    exit 0",
        "    ;;",
        "  build*)",
        `    echo "build-start" >> "${log}"`,
        "    # Wait briefly for the background browser process to prove overlap.",
        "    for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do",
        `      [ -f "${browserStarted}" ] && break`,
        "      /bin/sleep 0.05",
        "    done",
        `    if [ -f "${browserStarted}" ]; then`,
        `      echo "overlap-observed" >> "${log}"`,
        "    fi",
        '    if [ "${BUILD_EXIT:-0}" != "0" ]; then',
        `      echo "build-fail" >> "${log}"`,
        '      exit "${BUILD_EXIT}"',
        "    fi",
        `    echo "build-end" >> "${log}"`,
        "    exit 0",
        "    ;;",
        "  *)",
        "    exit 0",
        "    ;;",
        "esac",
        "",
      ].join("\n"),
      { mode: 0o755 }
    );

    const r = spawnSync("bash", ["-e", "-c", step.run], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ...env },
    });

    const events = existsSync(log)
      ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean)
      : [];
    return { status: r.status, events, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
  };

  it("overlaps browser provisioning with the build and succeeds when both pass", () => {
    const r = runOverlappedStep({});
    expect(r.status).toBe(0);
    expect(r.events).toContain("overlap-observed");
    expect(r.events).toContain("build-end");
    expect(r.events).toContain("browser-end-1");
  });

  it("retries browser provisioning once and still succeeds when the retry passes", () => {
    const r = runOverlappedStep({ INSTALL_FAIL_COUNT: "1" });
    expect(r.status).toBe(0);
    expect(r.events).toContain("browser-fail-1");
    expect(r.events).toContain("browser-end-2");
    expect(r.events).toContain("build-end");
  });

  it("blocks the job when browser provisioning fails after retry, even if the build passes", () => {
    const r = runOverlappedStep({ INSTALL_FAIL_COUNT: "2" });
    expect(r.status).not.toBe(0);
    expect(r.events).toContain("build-end");
    expect(r.events).toContain("browser-fail-2");
  });

  it("blocks the job when the build fails, and still waits for browser provisioning to finish", () => {
    const r = runOverlappedStep({ BUILD_EXIT: "1" });
    expect(r.status).not.toBe(0);
    expect(r.events).toContain("build-fail");
    expect(r.events).toContain("browser-end-1");
  });
});
