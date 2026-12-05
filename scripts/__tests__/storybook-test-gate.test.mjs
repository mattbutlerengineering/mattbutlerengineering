/**
 * Guards for the rialto Storybook browser-test gate (#8088).
 *
 * Two layers. `evaluateStorybookReport` is the verdict logic: any story failure
 * that is not on the explicit quarantine list fails the gate, and so does a
 * quarantined story that starts passing (or vanishes), so the list cannot rot.
 * The workflow half pins the CI wiring text-level, like the other *-workflow
 * tests here: the job lives in ci.yml as a CI Gate dependency (promoted from
 * rialto-visual.yml in #8117), installs Chromium, runs the gate script, and the
 * workflow is not silenced with `continue-on-error`.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  evaluateStorybookReport,
  findUnrunSuites,
  REQUIRED_STORY_FILES,
  summarizeVitestJson,
} from "../storybook-test-gate.mjs";
import UnhandledErrorsReporter from "../lib/storybook-gate-reporter.mjs";
import { getJob, jobRunText, loadWorkflow } from "../lib/workflow.mjs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

const OVERLAYS = "src/components/Dialog/Dialog.overlays.stories.tsx";

function result(file, title, status) {
  return { file, title, status };
}

const baseline = [
  result(OVERLAYS, "Combobox In Dialog", "passed"),
  result("src/components/Tag/Tag.stories.tsx", "Default", "passed"),
];

const quarantine = [
  {
    file: "src/components/ImageUpload/ImageUpload.stories.tsx",
    story: "Default",
    reason: "axe label-content-name-mismatch",
    issue: 1,
  },
];

describe("evaluateStorybookReport", () => {
  it("passes when everything passes and the quarantined story still fails", () => {
    const verdict = evaluateStorybookReport(
      [...baseline, result(quarantine[0].file, "Default", "failed")],
      quarantine
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.problems).toEqual([]);
  });

  it("fails on a new, unquarantined story failure", () => {
    const verdict = evaluateStorybookReport(
      [
        ...baseline,
        result("src/components/Tag/Tag.stories.tsx", "Dismissible", "failed"),
        result(quarantine[0].file, "Default", "failed"),
      ],
      quarantine
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join("\n")).toContain("Tag.stories.tsx > Dismissible");
  });

  it("fails when a quarantined story starts passing, so the list is pruned", () => {
    const verdict = evaluateStorybookReport(
      [...baseline, result(quarantine[0].file, "Default", "passed")],
      quarantine
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join("\n")).toContain("now passes");
  });

  it("fails when a quarantined story no longer exists", () => {
    const verdict = evaluateStorybookReport(baseline, quarantine);
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join("\n")).toContain("not found");
  });

  it("fails when the Dialog overlay guard did not run", () => {
    const verdict = evaluateStorybookReport(
      [
        result("src/components/Tag/Tag.stories.tsx", "Default", "passed"),
        result(quarantine[0].file, "Default", "failed"),
      ],
      quarantine
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join("\n")).toContain(OVERLAYS);
  });

  it("fails an empty report", () => {
    expect(evaluateStorybookReport([], []).ok).toBe(false);
  });

  it("names the Dialog overlay stories as required", () => {
    expect(REQUIRED_STORY_FILES).toContain(OVERLAYS);
  });
});

describe("summarizeVitestJson", () => {
  it("flattens vitest's json reporter into repo-relative file/title/status rows", () => {
    const rows = summarizeVitestJson({
      testResults: [
        {
          name: "/work/repo/packages/rialto/src/components/Tag/Tag.stories.tsx",
          assertionResults: [{ title: "Default", status: "passed" }],
        },
      ],
    });
    expect(rows).toEqual([result("src/components/Tag/Tag.stories.tsx", "Default", "passed")]);
  });
});

const FIXTURES = resolve(__dirname, "fixtures/storybook-gate");
const realQuarantine = JSON.parse(
  readFileSync(resolve(ROOT, "packages/rialto/storybook-quarantine.json"), "utf8")
);
const fixture = (name) => JSON.parse(readFileSync(resolve(FIXTURES, name), "utf8"));

/** The verdict the gate reaches for a real vitest json report. */
function verdictFor(report, extras = {}) {
  return evaluateStorybookReport(summarizeVitestJson(report), realQuarantine, {
    unrunSuites: findUnrunSuites(report),
    ...extras,
  });
}

// Fixtures are trimmed real vitest json reports, produced by mutating a story
// file in a clone: a module-level throw in Tag.stories.tsx, and a play function
// that navigates window.top and kills the runner.
describe("gate fails closed on runs that look green", () => {
  it("fails when a story file does not collect (module-level throw)", () => {
    const report = fixture("report-throw-toplevel.json");
    const tag = report.testResults.find((s) => s.name.endsWith("Tag/Tag.stories.tsx"));
    expect(tag.status).toBe("failed");
    expect(tag.assertionResults).toEqual([]);
    const verdict = verdictFor(report);
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join("\n")).toContain("src/components/Tag/Tag.stories.tsx");
  });

  it("fails when a story never ran to completion (runner killed, row pending)", () => {
    const report = fixture("report-kill.json");
    const rows = summarizeVitestJson(report);
    expect(rows.find((r) => r.title === "Kills").status).toBe("pending");
    const verdict = verdictFor(report);
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join("\n")).toContain("ZReview.stories.tsx > Kills");
  });

  it("fails on an unhandled error even when every story row looks fine", () => {
    const verdict = verdictFor(fixture("report-throw-toplevel.json"), {
      unrunSuites: [],
      unhandledErrors: [{ name: "Error", message: "review-unhandled" }],
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join("\n")).toContain("review-unhandled");
  });

  it("fails when vitest did not report a clean finish", () => {
    const verdict = verdictFor(fixture("report-throw-toplevel.json"), {
      unrunSuites: [],
      reason: "interrupted",
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join("\n")).toContain("interrupted");
  });
});

describe("storybook-gate-reporter", () => {
  it("writes the unhandled errors and the run reason where the gate reads them", () => {
    const file = join(mkdtempSync(join(tmpdir(), "gate-reporter-")), "run.json");
    process.env.STORYBOOK_GATE_RUN_FILE = file;
    try {
      new UnhandledErrorsReporter().onTestRunEnd(
        [],
        [{ name: "Error", message: "boom", stack: "x" }],
        "passed"
      );
    } finally {
      delete process.env.STORYBOOK_GATE_RUN_FILE;
    }
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      reason: "passed",
      unhandledErrors: [{ name: "Error", message: "boom" }],
    });
  });
});

describe("turbo cache inputs", () => {
  it("hash the quarantine file the scripts suite reads, for test and test:coverage", () => {
    const turbo = JSON.parse(readFileSync(resolve(ROOT, "scripts/turbo.json"), "utf8"));
    for (const task of ["test", "test:coverage"]) {
      expect(turbo.tasks[task].inputs).toContain(
        "$TURBO_ROOT$/packages/rialto/storybook-quarantine.json"
      );
    }
  });
});

describe("quarantine list", () => {
  const list = JSON.parse(readFileSync(resolve(ROOT, "packages/rialto/storybook-quarantine.json")));

  it("names every entry by file and story, with a reason and a tracking issue", () => {
    for (const entry of list) {
      expect(entry.file).toMatch(/^src\/.*\.stories\.tsx$/);
      expect(entry.story.length).toBeGreaterThan(0);
      expect(entry.reason.length).toBeGreaterThan(10);
      expect(Number.isInteger(entry.issue)).toBe(true);
    }
  });
});

describe("ci.yml — storybook-tests job (promoted from rialto-visual.yml, #8117)", () => {
  const CI_PATH = resolve(ROOT, ".github/workflows/ci.yml");
  const ci = loadWorkflow(CI_PATH);
  const job = getJob(ci, "storybook-tests");

  it("defines the job", () => {
    expect(job, "job storybook-tests is missing from ci.yml").not.toBeNull();
  });

  it("is a CI Gate dependency", () => {
    expect(getJob(ci, "ci-gate").needs).toContain("storybook-tests");
  });

  it("installs Chromium and runs the gate script, not bare test:storybook", () => {
    const run = jobRunText(job);
    expect(run).toContain("playwright install chromium");
    expect(run).toContain("node scripts/storybook-test-gate.mjs");
  });

  it("bounds every Playwright install attempt with timeout and retries the download (#8678)", () => {
    // #8678: `playwright install --with-deps` hung retrying an unreachable
    // apt mirror for the job's entire 15-minute budget with zero retry, so
    // the job was cancelled with no actionable signal. Confirmed live on
    // #8682: three short (300s) bounded attempts weren't long enough for apt
    // to fail over from the dead primary mirror, so one long (720s) attempt
    // plus one short retry replaced them.
    //
    // That bought reliability with wall time on the required path: measured
    // over the 188 `ci.yml` runs carrying this job (2026-11-30..2026-12-05) the
    // install step was 19s at the median but 161-737s on 13 runs, 11 of which
    // are the runs where this job set the critical path to `CI Gate`. So the
    // two halves are now separate commands: the browser download (no apt —
    // bounded and retried, and the retry's failure fails the step) and the OS
    // libraries (apt — bounded much tighter and best-effort, because the
    // ubuntu-latest image already ships them and the gate below fails loudly
    // on one that is genuinely missing). Every attempt is still bounded.
    const installStep = job.steps.find((step) =>
      (step.run ?? "").includes("playwright install chromium")
    );
    expect(installStep, "no step runs playwright install chromium").not.toBeNull();
    expect(installStep.run, "--with-deps re-couples the download to apt").not.toContain(
      "playwright install --with-deps"
    );
    const downloads =
      installStep.run.match(/pnpm --dir packages\/rialto exec playwright install chromium/g) ?? [];
    expect(downloads.length, "the browser download is attempted twice").toBe(2);
    const timeoutCalls = installStep.run.match(/\btimeout\b/g) ?? [];
    expect(timeoutCalls.length, "every attempt is bounded").toBeGreaterThanOrEqual(3);
    expect(installStep.run).toMatch(/\btimeout\b[^\n]*playwright install-deps chromium/);
  });

  it("gives the install step's bounded attempts room inside the job timeout (#8678)", () => {
    // Worst case install time (every `timeout N` bound, plus retry sleeps)
    // must fit well inside the job's own timeout-minutes, with headroom left
    // for checkout/setup/deps-install before it and the actual test run after.
    const installStep = job.steps.find((step) =>
      (step.run ?? "").includes("playwright install chromium")
    );
    // `timeout [-k GRACE] LIMIT cmd`: the worst case is LIMIT plus the kill
    // grace, so both numbers count.
    const timeoutSeconds = [
      ...installStep.run.matchAll(/\btimeout\s+(?:-k\s+(\d+)\s+)?(\d+)\b/g),
    ].flatMap((m) => [Number(m[1] ?? 0), Number(m[2])]);
    const sleepSeconds = [...installStep.run.matchAll(/\bsleep\s+(\d+)/g)].map((m) => Number(m[1]));
    const worstCaseSeconds =
      timeoutSeconds.reduce((a, b) => a + b, 0) + sleepSeconds.reduce((a, b) => a + b, 0);
    const jobTimeoutSeconds = job["timeout-minutes"] * 60;
    expect(worstCaseSeconds).toBeLessThan(jobTimeoutSeconds - 180);
  });

  it("is never silenced with continue-on-error", () => {
    expect(job["continue-on-error"]).toBeUndefined();
    expect(job.steps.filter((step) => "continue-on-error" in step)).toEqual([]);
  });

  it("skips (which the gate counts as pass) unless rialto-relevant files changed", () => {
    expect(job.needs).toContain("prepare");
    expect(job.if).toContain("needs.prepare.outputs.has_rialto == 'true'");
    expect(ci.jobs.prepare.outputs).toHaveProperty("has_rialto");
  });

  it("prepare's change detection flags the files that define the suite", () => {
    const run = jobRunText(ci.jobs.prepare);
    for (const path of [
      "packages/rialto/",
      "scripts/storybook-test-gate.mjs",
      "scripts/lib/storybook-gate-reporter.mjs",
      "pnpm-lock.yaml",
      ".github/workflows/ci.yml",
    ]) {
      expect(run, `${path} in the has_rialto filter`).toContain(path);
    }
  });

  it("no longer runs a second copy from rialto-visual.yml", () => {
    const visual = loadWorkflow(resolve(ROOT, ".github/workflows/rialto-visual.yml"));
    expect(visual.jobs).not.toHaveProperty("storybook-tests");
  });
});
