import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  smokeTestsRanAndFailed,
  isRegressionTransition,
  shouldAutoRevert,
  isTestOnlyChange,
} from "../rollback-smoke-test-gate.mjs";

describe("smokeTestsRanAndFailed", () => {
  it("returns false when there are no jobs at all", () => {
    expect(smokeTestsRanAndFailed([])).toBe(false);
  });

  it("returns false when every job succeeded", () => {
    const jobs = [
      { name: "Post-Deploy Smoke Test", conclusion: "success", steps: [] },
      { name: "Playwright Smoke Tests", conclusion: "success", steps: [] },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(false);
  });

  it("returns false when playwright-smoke failed solely because the deploy poll timed out (#5006 gap)", () => {
    const jobs = [
      {
        name: "Playwright Smoke Tests",
        conclusion: "failure",
        steps: [
          { name: "Poll for deploy to land", conclusion: "failure" },
          { name: "Run smoke tests", conclusion: "skipped" },
        ],
      },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(false);
  });

  it("returns false when the 'Run smoke tests' step is absent entirely (API shape surprise) — fails closed", () => {
    const jobs = [
      {
        name: "Playwright Smoke Tests",
        conclusion: "failure",
        steps: [{ name: "Poll for deploy to land", conclusion: "failure" }],
      },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(false);
  });

  it("returns true when the deploy was confirmed but the smoke tests genuinely failed", () => {
    const jobs = [
      {
        name: "Playwright Smoke Tests",
        conclusion: "failure",
        steps: [
          { name: "Poll for deploy to land", conclusion: "success" },
          { name: "Run smoke tests", conclusion: "failure" },
        ],
      },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(true);
  });

  it("returns true when the curl-based Post-Deploy Smoke Test job fails (no poll step exists there)", () => {
    const jobs = [
      {
        name: "Post-Deploy Smoke Test",
        conclusion: "failure",
        steps: [{ name: "Smoke test deployed sites", conclusion: "failure" }],
      },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(true);
  });

  it("returns false when the smoke step succeeded but a reporting step failed (run 42296408462, #8435)", () => {
    const jobs = [
      {
        name: "Post-Deploy Smoke Test",
        conclusion: "failure",
        steps: [
          { name: "Set up job", conclusion: "success" },
          { name: "Smoke test deployed sites", conclusion: "success" },
          { name: "Find most recent merged PR", conclusion: "success" },
          { name: "Post results to PR", conclusion: "failure" },
        ],
      },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(false);
    const previous = [{ name: "Post-Deploy Smoke Test", conclusion: "success", steps: [] }];
    expect(shouldAutoRevert(jobs, previous)).toBe(false);
  });

  it("returns false when the curl job failed but its smoke step is absent — fails closed", () => {
    const jobs = [{ name: "Post-Deploy Smoke Test", conclusion: "failure", steps: [] }];
    expect(smokeTestsRanAndFailed(jobs)).toBe(false);
  });

  // The API-surface probe moved into this job (post-deploy-check.yml now pays
  // one billing floor for both single-shot probes, mbe-dev-speed #10180). While
  // it was its own job any failure there was genuine evidence, because that job
  // had no best-effort reporting step; folded in here it has to be read from
  // its own step, or the merge would silently drop a guard-missing breach from
  // auto-rollback's evidence.
  it("returns true when the API-surface probe step failed inside the curl job", () => {
    const jobs = [
      {
        name: "Post-Deploy Smoke Test",
        conclusion: "failure",
        steps: [
          { name: "Smoke test deployed sites", conclusion: "success" },
          { name: "Post results to PR", conclusion: "success" },
          { name: "Probe deployed API surface", conclusion: "failure" },
        ],
      },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(true);
  });

  // Merging the probes merged their baselines: `isRegressionTransition` keys on
  // the job name, and both probes now share one. A standing red in either probe
  // therefore suppresses auto-revert for a new failure in the other. That is the
  // conservative direction and the same standing-red state that produced the
  // five false-positive reverts of 2026-09-11, so it is pinned as intended
  // rather than fixed.
  it("suppresses a revert while the other probe is standing red", () => {
    const jobs = [
      {
        name: "Post-Deploy Smoke Test",
        conclusion: "failure",
        steps: [
          { name: "Smoke test deployed sites", conclusion: "failure" },
          { name: "Probe deployed API surface", conclusion: "failure" },
        ],
      },
    ];
    // Genuine evidence of *something*: both probes failed.
    expect(smokeTestsRanAndFailed(jobs)).toBe(true);
    // But the job was already red on the previous run, so no transition.
    const previous = [{ name: "Post-Deploy Smoke Test", conclusion: "failure", steps: [] }];
    expect(shouldAutoRevert(jobs, previous)).toBe(false);
    // Green on the previous run is the transition that does authorize it.
    const wasGreen = [{ name: "Post-Deploy Smoke Test", conclusion: "success", steps: [] }];
    expect(shouldAutoRevert(jobs, wasGreen)).toBe(true);
  });

  it("still returns false when only a reporting step failed and both probes passed", () => {
    const jobs = [
      {
        name: "Post-Deploy Smoke Test",
        conclusion: "failure",
        steps: [
          { name: "Smoke test deployed sites", conclusion: "success" },
          { name: "Post results to PR", conclusion: "failure" },
          { name: "Probe deployed API surface", conclusion: "success" },
        ],
      },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(false);
  });

  it("returns true when the API Surface Invariants job fails (no poll step exists there)", () => {
    const jobs = [
      {
        name: "API Surface Invariants",
        conclusion: "failure",
        steps: [{ name: "Probe deployed API surface", conclusion: "failure" }],
      },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(true);
  });

  it("returns true when one job is a poll-timeout-only failure but a sibling job genuinely failed", () => {
    const jobs = [
      {
        name: "Playwright Smoke Tests",
        conclusion: "failure",
        steps: [
          { name: "Poll for deploy to land", conclusion: "failure" },
          { name: "Run smoke tests", conclusion: "skipped" },
        ],
      },
      {
        name: "API Surface Invariants",
        conclusion: "failure",
        steps: [{ name: "Probe deployed API surface", conclusion: "failure" }],
      },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(true);
  });

  it("treats a cancelled 'Run smoke tests' step as not a genuine failure", () => {
    const jobs = [
      {
        name: "Playwright Smoke Tests",
        conclusion: "failure",
        steps: [
          { name: "Poll for deploy to land", conclusion: "failure" },
          { name: "Run smoke tests", conclusion: "cancelled" },
        ],
      },
    ];
    expect(smokeTestsRanAndFailed(jobs)).toBe(false);
  });

  it("degrades to false on non-array input (fails closed)", () => {
    expect(smokeTestsRanAndFailed(undefined)).toBe(false);
    expect(smokeTestsRanAndFailed(null)).toBe(false);
  });
});

describe("isRegressionTransition", () => {
  const apiSurfaceFailure = {
    name: "API Surface Invariants",
    conclusion: "failure",
    steps: [{ name: "Probe deployed API surface", conclusion: "failure" }],
  };

  it("returns false when the same job was ALREADY failing on the previous run (the standing-red trap)", () => {
    // The real 2026-09-11 incident: `API Surface Invariants` had failed on
    // every deploy since 2026-09-07 (the /public/v1 ingress defect, an
    // infrastructure state problem). Four unrelated commits were blamed.
    const previous = [{ name: "API Surface Invariants", conclusion: "failure", steps: [] }];
    expect(isRegressionTransition([apiSurfaceFailure], previous)).toBe(false);
  });

  it("returns true when the job went success -> failure (a real regression)", () => {
    const previous = [{ name: "API Surface Invariants", conclusion: "success", steps: [] }];
    expect(isRegressionTransition([apiSurfaceFailure], previous)).toBe(true);
  });

  it("returns false when there is no previous run to compare against — fails closed", () => {
    expect(isRegressionTransition([apiSurfaceFailure], [])).toBe(false);
    expect(isRegressionTransition([apiSurfaceFailure], undefined)).toBe(false);
    expect(isRegressionTransition([apiSurfaceFailure], null)).toBe(false);
  });

  it("returns false when the failing job did not exist on the previous run — fails closed", () => {
    const previous = [{ name: "Playwright Smoke Tests", conclusion: "success", steps: [] }];
    expect(isRegressionTransition([apiSurfaceFailure], previous)).toBe(false);
  });

  it("treats a previous cancelled/skipped conclusion as no proof of green — fails closed", () => {
    for (const conclusion of ["cancelled", "skipped", null, undefined]) {
      const previous = [{ name: "API Surface Invariants", conclusion, steps: [] }];
      expect(isRegressionTransition([apiSurfaceFailure], previous)).toBe(false);
    }
  });

  it("does not count a green run that skipped its smoke tests as proof of green (#15122)", () => {
    const run = (conclusion, smoke) => [
      {
        name: "Playwright Smoke Tests",
        conclusion,
        steps: [
          { name: "Poll for deploy to land", conclusion: "success" },
          { name: "Run smoke tests", conclusion: smoke },
        ],
      },
    ];
    expect(isRegressionTransition(run("failure", "failure"), run("success", "skipped"))).toBe(
      false
    );
    expect(isRegressionTransition(run("failure", "failure"), run("success", "success"))).toBe(true);
  });

  it("returns false when nothing in the current run is a genuine failure", () => {
    const current = [
      {
        name: "Playwright Smoke Tests",
        conclusion: "failure",
        steps: [
          { name: "Poll for deploy to land", conclusion: "failure" },
          { name: "Run smoke tests", conclusion: "skipped" },
        ],
      },
    ];
    const previous = [{ name: "Playwright Smoke Tests", conclusion: "success", steps: [] }];
    expect(isRegressionTransition(current, previous)).toBe(false);
  });

  it("one newly-red job is enough even when another was already red", () => {
    const current = [
      apiSurfaceFailure,
      {
        name: "Post-Deploy Smoke Test",
        conclusion: "failure",
        steps: [{ name: "Smoke test deployed sites", conclusion: "failure" }],
      },
    ];
    const previous = [
      { name: "API Surface Invariants", conclusion: "failure", steps: [] },
      { name: "Post-Deploy Smoke Test", conclusion: "success", steps: [] },
    ];
    expect(isRegressionTransition(current, previous)).toBe(true);
  });
});

describe("shouldAutoRevert", () => {
  it("is false for a standing red, even though the smoke gate alone says the failure is genuine", () => {
    const current = [
      {
        name: "API Surface Invariants",
        conclusion: "failure",
        steps: [{ name: "Probe deployed API surface", conclusion: "failure" }],
      },
    ];
    const previous = [{ name: "API Surface Invariants", conclusion: "failure", steps: [] }];
    // The pre-existing gate on its own would have opened the revert PR.
    expect(smokeTestsRanAndFailed(current)).toBe(true);
    expect(shouldAutoRevert(current, previous)).toBe(false);
  });

  it("is true only when the failure is both genuine and newly red", () => {
    const current = [
      {
        name: "Playwright Smoke Tests",
        conclusion: "failure",
        steps: [
          { name: "Poll for deploy to land", conclusion: "success" },
          { name: "Run smoke tests", conclusion: "failure" },
        ],
      },
    ];
    const previous = [{ name: "Playwright Smoke Tests", conclusion: "success", steps: [] }];
    expect(shouldAutoRevert(current, previous)).toBe(true);
  });

  it("is false when the deploy could not be verified, regardless of history", () => {
    const current = [
      {
        name: "Playwright Smoke Tests",
        conclusion: "failure",
        steps: [
          { name: "Poll for deploy to land", conclusion: "failure" },
          { name: "Run smoke tests", conclusion: "skipped" },
        ],
      },
    ];
    const previous = [{ name: "Playwright Smoke Tests", conclusion: "success", steps: [] }];
    expect(shouldAutoRevert(current, previous)).toBe(false);
  });
});

describe("auto-rollback.yml wiring", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/auto-rollback.yml", import.meta.url),
    "utf-8"
  );

  it("gates the revert PR on should_auto_revert, not the smoke gate alone", () => {
    // The conjunction is the whole point: smoke_tests_ran_and_failed answers
    // "is this genuine", never "did this commit cause it". Gating on it alone
    // is what opened five false-positive revert PRs on 2026-09-11.
    const revertCondition = workflow
      .split("\n")
      .find((line) => line.includes("if:") && line.includes("steps.agent-check.outputs.is_agent"));

    expect(revertCondition).toBeDefined();
    expect(revertCondition).toContain("steps.smoke-gate.outputs.should_auto_revert == 'true'");
    expect(revertCondition).not.toContain("smoke_tests_ran_and_failed");
  });

  it("still runs the gate script that produces that output", () => {
    expect(workflow).toContain("node scripts/rollback-smoke-test-gate.mjs --run-id");
  });
});

describe("auto-rollback.yml skip branches are exhaustive", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/auto-rollback.yml", import.meta.url),
    "utf-8"
  );

  /** Every `if:` on a step inside the check-and-rollback job. */
  const conditions = workflow
    .split("\n")
    .filter((line) => line.trimStart().startsWith("if:"))
    .map((line) => line.trim());

  it("explains the standing-red case instead of silently doing nothing", () => {
    // smoke_tests_ran_and_failed == true && should_auto_revert != true is a
    // reachable state (it is the whole point of the transition gate). If no
    // step matches it, the job runs, reverts nothing, and says nothing.
    const standingRed = conditions.find(
      (condition) =>
        condition.includes("smoke_tests_ran_and_failed == 'true'") &&
        condition.includes("should_auto_revert != 'true'")
    );
    expect(standingRed).toBeDefined();
  });

  it("keeps the unverified-deploy skip scoped to its own case", () => {
    const unverified = conditions.find((condition) =>
      condition.includes("smoke_tests_ran_and_failed != 'true'")
    );
    expect(unverified).toBeDefined();
    // It must NOT also claim the standing-red case, or the two notices overlap
    // and the log stops distinguishing "never ran" from "was already red".
    expect(unverified).not.toContain("should_auto_revert");
  });
});

describe("isTestOnlyChange (#12554)", () => {
  it.each([
    ["tests/smoke/smoke.spec.ts"],
    ["apps/rialto-web/src/routes.test.tsx"],
    ["scripts/__tests__/a.test.mjs", "services/reservations/src/lib/b.spec.ts"],
    ["apps/hospitality/e2e/helpers/mock.ts"],
  ])("is true when every changed file is a test file: %s", (...files) => {
    expect(isTestOnlyChange(files)).toBe(true);
  });

  it.each([
    ["apps/rialto-web/src/routes.tsx"],
    ["tests/smoke/smoke.spec.ts", "apps/rialto-web/src/routes.tsx"],
    [".github/workflows/post-deploy-check.yml"],
    ["apps/rialto-web/src/pages/test/index.tsx"],
    ["apps/rialto-web/public/openapi.spec.json"],
    // app.ts imports this at production startup, via demo-venue.ts
    ["services/reservations/src/test/seed-venues.ts"],
    // a directory name alone does not prove a file is left out of the build
    ["services/reservations/src/lib/__fixtures__/brand/a.json"],
  ])("is false when any changed file can reach production: %s", (...files) => {
    expect(isTestOnlyChange(files)).toBe(false);
  });

  it("fails toward rollback when the file list is empty or unreadable", () => {
    expect(isTestOnlyChange([])).toBe(false);
    expect(isTestOnlyChange(undefined)).toBe(false);
  });
});

describe("auto-rollback.yml test-only interlock (#12554)", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/auto-rollback.yml", import.meta.url),
    "utf8"
  );

  it("hands the deployed commit to the gate", () => {
    expect(workflow).toContain('--commit "$HEAD_SHA"');
  });

  it("does not open a revert PR for a test-only commit", () => {
    const step = workflow.slice(workflow.indexOf("- name: Create revert PR"));
    expect(step.split("env:")[0]).toContain("steps.smoke-gate.outputs.test_only != 'true'");
  });

  it("says why it skipped", () => {
    expect(workflow).toContain("Skip rollback (test-only commit)");
  });
});
