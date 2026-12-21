import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { load as loadYaml } from "js-yaml";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COORDINATION_LABELS } from "@mbe/gh-client";
import {
  DEFAULT_THRESHOLD,
  DEFAULT_OVERDUE_TOLERANCE_HOURS,
  DEFAULT_FLAPPING_MIN_SAMPLE,
  DEFAULT_FLAPPING_RATE_PCT,
  DEPLOY_WORKFLOW_FILES,
  MAIN_PUSH_WORKFLOW_FILES,
  CANCELLED_IS_FAILURE_WORKFLOW_FILES,
  findMainPushWorkflows,
  findUnwatchedMainPushWorkflows,
  MAIN_PUSH_WATCH_EXEMPT_FILES,
  hasMainPushTrigger,
  mainPushRunArgs,
  mainPushRateRunArgs,
  classifyScheduledWorkflowHealth,
  newestRemediatingSuccessAt,
  REMEDIATION_SUCCESS_EVENTS,
  successPostdatesFailures,
  latestSuccessRunArgs,
  classifyFailureRate,
  hasScheduleTrigger,
  findScheduledWorkflows,
  findDeployWorkflows,
  findUnwatchedDeployWorkflows,
  DEPLOY_WATCH_EXEMPT_FILES,
  looksLikeDeployWorkflow,
  buildScheduledFailureTitle,
  buildDeployFailureTitle,
  extractWorkflowNameFromIssueTitle,
  buildScheduledFailureBody,
  buildDeployFailureBody,
  runScheduledWorkflowHealthCheck,
  resolveWorkflowModifiedAt,
  resolveWorkflowModifiedAtViaApi,
  classifyRunRecency,
  extractScheduleCrons,
  estimateCronPeriodDays,
  estimateFailureCadenceDays,
  cadenceFailureThreshold,
  resolveWorkflowPeriodDays,
  buildMissedRunTitle,
  extractWorkflowNameFromMissedRunTitle,
  buildMissedRunBody,
  runScheduledWorkflowRecencyCheck,
  buildFlappingFailureTitle,
  extractWorkflowNameFromFlappingTitle,
  buildFlappingFailureBody,
  runWorkflowFailureRateCheck,
} from "../scheduled-workflow-health.mjs";

describe("classifyScheduledWorkflowHealth", () => {
  it("reports healthy when the most recent runs are not all failures", () => {
    const runs = [
      { conclusion: "success", url: "u1" },
      { conclusion: "failure", url: "u2" },
      { conclusion: "success", url: "u3" },
    ];
    expect(classifyScheduledWorkflowHealth({ runs, threshold: 3 })).toEqual({
      status: "healthy",
      streak: 0,
      failingRuns: [],
    });
  });

  it("reports failing-streak when exactly threshold runs are all failures", () => {
    const runs = [
      { conclusion: "failure", url: "u1" },
      { conclusion: "failure", url: "u2" },
      { conclusion: "failure", url: "u3" },
    ];
    const result = classifyScheduledWorkflowHealth({ runs, threshold: 3 });
    expect(result.status).toBe("failing-streak");
    expect(result.streak).toBe(3);
    expect(result.failingRuns).toEqual(runs);
  });

  it("reports healthy when a failing streak is broken by an older success", () => {
    const runs = [
      { conclusion: "failure", url: "u1" },
      { conclusion: "failure", url: "u2" },
      { conclusion: "success", url: "u3" },
      { conclusion: "failure", url: "u4" },
    ];
    expect(classifyScheduledWorkflowHealth({ runs, threshold: 3 }).status).toBe("healthy");
  });

  it("excludes cancelled/skipped runs entirely rather than counting them as failures", () => {
    const runs = [
      { conclusion: "skipped", url: "u1" },
      { conclusion: "skipped", url: "u2" },
      { conclusion: "skipped", url: "u3" },
      { conclusion: "skipped", url: "u4" },
    ];
    expect(classifyScheduledWorkflowHealth({ runs, threshold: 3 })).toEqual({
      status: "insufficient-history",
      streak: 0,
      failingRuns: [],
    });
  });

  it("reports insufficient-history when fewer than threshold completed runs exist", () => {
    const runs = [
      { conclusion: "failure", url: "u1" },
      { conclusion: "failure", url: "u2" },
    ];
    const result = classifyScheduledWorkflowHealth({ runs, threshold: 3 });
    expect(result.status).toBe("insufficient-history");
    expect(result.streak).toBe(2);
  });

  it("excludes cancelled runs from the streak without treating them as breaking it", () => {
    const runs = [
      { conclusion: "failure", url: "u1" },
      { conclusion: "cancelled", url: "u2" },
      { conclusion: "failure", url: "u3" },
      { conclusion: "failure", url: "u4" },
    ];
    const result = classifyScheduledWorkflowHealth({ runs, threshold: 3 });
    expect(result.status).toBe("failing-streak");
    expect(result.failingRuns.map((r) => r.url)).toEqual(["u1", "u3", "u4"]);
  });

  it("defaults threshold to DEFAULT_THRESHOLD when omitted", () => {
    expect(DEFAULT_THRESHOLD).toBe(3);
    const runs = [
      { conclusion: "failure", url: "u1" },
      { conclusion: "failure", url: "u2" },
      { conclusion: "failure", url: "u3" },
    ];
    expect(classifyScheduledWorkflowHealth({ runs }).status).toBe("failing-streak");
  });

  // A non-numeric --threshold reaches this function as NaN, and every
  // comparison against NaN is false: `relevant.length < NaN` does not
  // short-circuit to insufficient-history, `slice(0, NaN)` yields [], and
  // `[].every(...)` is vacuously true — so an unguarded NaN classifies EVERY
  // scheduled workflow as failing and files a ci-fix issue for each of them.
  // Threshold 0 reaches the same vacuous-truth path by a different route.
  it.each([
    ["NaN (a non-numeric --threshold)", Number.NaN],
    ["zero", 0],
    ["negative", -1],
    ["fractional", 2.5],
  ])("never reports failing-streak on a vacuous window: threshold %s", (_label, threshold) => {
    const runs = [
      { conclusion: "success", url: "u1" },
      { conclusion: "success", url: "u2" },
      { conclusion: "success", url: "u3" },
      { conclusion: "success", url: "u4" },
    ];
    expect(classifyScheduledWorkflowHealth({ runs, threshold }).status).not.toBe("failing-streak");
  });

  // #4291: the classifier read run history with no reference to when the
  // workflow was last changed, so a workflow that was broken, fixed, and not
  // yet re-run was indistinguishable from a chronically broken one. On the
  // detector's first live run that was 2 of 5 findings (#4287 chaos-agent,
  // #4290 resource-audit — the latter by 1h39m).
  describe("workflowModifiedAt (fix-vs-failure ordering)", () => {
    const FAILURES_AUG_10 = [
      { conclusion: "failure", url: "u1", createdAt: "2026-08-10T09:00:00Z" },
      { conclusion: "failure", url: "u2", createdAt: "2026-08-03T09:00:00Z" },
      { conclusion: "failure", url: "u3", createdAt: "2026-07-27T09:00:00Z" },
    ];

    it("reports awaiting-rerun when every failing run predates the workflow's last change", () => {
      const result = classifyScheduledWorkflowHealth({
        runs: FAILURES_AUG_10,
        threshold: 3,
        workflowModifiedAt: "2026-08-15T05:56:20Z",
      });
      expect(result.status).toBe("awaiting-rerun");
    });

    it("never reports failing-streak for an awaiting-rerun workflow", () => {
      const result = classifyScheduledWorkflowHealth({
        runs: FAILURES_AUG_10,
        threshold: 3,
        workflowModifiedAt: "2026-08-15T05:56:20Z",
      });
      expect(result.status).not.toBe("failing-streak");
    });

    it("still reports failing-streak when a failing run postdates the change (#4286/#4289 must survive)", () => {
      const runs = [
        { conclusion: "failure", url: "u1", createdAt: "2026-08-14T09:00:00Z" },
        { conclusion: "failure", url: "u2", createdAt: "2026-08-07T09:00:00Z" },
        { conclusion: "failure", url: "u3", createdAt: "2026-07-31T09:00:00Z" },
      ];
      const result = classifyScheduledWorkflowHealth({
        runs,
        threshold: 3,
        workflowModifiedAt: "2026-08-03T00:00:00Z",
      });
      expect(result.status).toBe("failing-streak");
      expect(result.streak).toBe(3);
    });

    // The exact #4290 margin: last failing run 1h39m BEFORE the fix landed.
    it("does not flag a failing run 99 minutes before the modification timestamp", () => {
      const runs = [
        { conclusion: "failure", url: "u1", createdAt: "2026-08-15T04:17:27Z" },
        { conclusion: "failure", url: "u2", createdAt: "2026-08-08T04:43:46Z" },
        { conclusion: "failure", url: "u3", createdAt: "2026-08-01T06:18:22Z" },
      ];
      const result = classifyScheduledWorkflowHealth({
        runs,
        threshold: 3,
        workflowModifiedAt: "2026-08-15T05:56:20Z",
      });
      expect(result.status).toBe("awaiting-rerun");
    });

    it("keeps current behavior when workflowModifiedAt is absent", () => {
      expect(classifyScheduledWorkflowHealth({ runs: FAILURES_AUG_10, threshold: 3 }).status).toBe(
        "failing-streak"
      );
    });

    it("keeps current behavior when workflowModifiedAt is unparseable", () => {
      const result = classifyScheduledWorkflowHealth({
        runs: FAILURES_AUG_10,
        threshold: 3,
        workflowModifiedAt: "not-a-date",
      });
      expect(result.status).toBe("failing-streak");
    });

    it("keeps current behavior when runs carry no createdAt to compare", () => {
      const runs = [
        { conclusion: "failure", url: "u1" },
        { conclusion: "failure", url: "u2" },
        { conclusion: "failure", url: "u3" },
      ];
      const result = classifyScheduledWorkflowHealth({
        runs,
        threshold: 3,
        workflowModifiedAt: "2026-08-15T05:56:20Z",
      });
      expect(result.status).toBe("failing-streak");
    });
  });

  it("falls back to DEFAULT_THRESHOLD when threshold is not a positive integer", () => {
    const runs = [
      { conclusion: "failure", url: "u1" },
      { conclusion: "failure", url: "u2" },
    ];
    // Two failures is below DEFAULT_THRESHOLD (3), so the fallback must read
    // as insufficient-history rather than as a streak of length NaN/0.
    expect(classifyScheduledWorkflowHealth({ runs, threshold: Number.NaN })).toEqual({
      status: "insufficient-history",
      streak: 2,
      failingRuns: [],
    });
  });
});

describe("hasScheduleTrigger", () => {
  it("detects a schedule trigger nested under a bare on: key", () => {
    const source = `name: Foo\n\non:\n  schedule:\n    - cron: "0 8 * * *"\n  workflow_dispatch:\n\njobs:\n  x:\n    runs-on: ubuntu-latest\n`;
    expect(hasScheduleTrigger(source)).toBe(true);
  });

  it("returns false when there is no schedule trigger", () => {
    const source = `name: Foo\n\non:\n  push:\n    branches: [main]\n\njobs:\n  x:\n    runs-on: ubuntu-latest\n`;
    expect(hasScheduleTrigger(source)).toBe(false);
  });

  it("returns false when there is no on: block at all", () => {
    expect(hasScheduleTrigger("name: Foo\njobs:\n  x:\n    runs-on: ubuntu-latest\n")).toBe(false);
  });
});

describe("findScheduledWorkflows", () => {
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "scheduled-workflows-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("finds only workflow files with a schedule trigger, sorted by file name", () => {
    writeFileSync(
      join(dir, "b-scheduled.yml"),
      `name: B Scheduled\non:\n  schedule:\n    - cron: "0 9 * * *"\n`
    );
    writeFileSync(
      join(dir, "a-scheduled.yml"),
      `name: A Scheduled\non:\n  schedule:\n    - cron: "0 8 * * *"\n`
    );
    writeFileSync(
      join(dir, "not-scheduled.yml"),
      `name: Not Scheduled\non:\n  push:\n    branches: [main]\n`
    );

    const result = findScheduledWorkflows(dir);
    expect(result).toEqual([
      { name: "A Scheduled", file: "a-scheduled.yml", path: ".github/workflows/a-scheduled.yml" },
      { name: "B Scheduled", file: "b-scheduled.yml", path: ".github/workflows/b-scheduled.yml" },
    ]);
  });

  it("falls back to the file name when a workflow has no name: field", () => {
    writeFileSync(join(dir, "unnamed.yml"), `on:\n  schedule:\n    - cron: "0 8 * * *"\n`);
    const result = findScheduledWorkflows(dir);
    expect(result).toEqual([
      { name: "unnamed.yml", file: "unnamed.yml", path: ".github/workflows/unnamed.yml" },
    ]);
  });
});

describe("buildScheduledFailureTitle / extractWorkflowNameFromIssueTitle", () => {
  it("round-trips the workflow name through the deterministic title", () => {
    const title = buildScheduledFailureTitle("release.yml", 3);
    expect(title).toBe("ci-fix: release.yml has failed 3 consecutive scheduled runs");
    expect(extractWorkflowNameFromIssueTitle({ title })).toBe("release.yml");
  });

  it("returns null for a title that doesn't match the pattern", () => {
    expect(extractWorkflowNameFromIssueTitle({ title: "unrelated issue" })).toBeNull();
  });
});

describe("buildScheduledFailureBody", () => {
  it("includes the workflow path, streak length, and failing run URLs", () => {
    const body = buildScheduledFailureBody({
      workflowPath: ".github/workflows/release.yml",
      streak: 3,
      runs: [
        { url: "https://github.com/x/y/actions/runs/1" },
        { url: "https://github.com/x/y/actions/runs/2" },
      ],
    });
    expect(body).toContain(".github/workflows/release.yml");
    expect(body).toContain("3 consecutive");
    expect(body).toContain("https://github.com/x/y/actions/runs/1");
    expect(body).toContain("https://github.com/x/y/actions/runs/2");
  });
});

describe("buildScheduledFailureBody with cancelled runs counted (#8376)", () => {
  it("says the cancelled (timed-out) runs are the streak instead of claiming they were excluded", () => {
    const body = buildScheduledFailureBody({
      workflowPath: ".github/workflows/nightly-compliance.yml",
      streak: 3,
      runs: [{ url: "https://github.com/x/y/actions/runs/1" }],
      cancelledCountsAsFailure: true,
    });
    expect(body).not.toContain("`cancelled` or `skipped` are excluded");
    expect(body).toContain("`cancelled` runs (job timeouts) count toward this streak");
  });
});

describe("runScheduledWorkflowHealthCheck", () => {
  it("files one ci-fix issue for a failing-streak workflow and skips a healthy one", () => {
    const workflows = [
      { name: "release.yml", path: ".github/workflows/release.yml" },
      { name: "healthy.yml", path: ".github/workflows/healthy.yml" },
    ];
    const runsByWorkflow = {
      "release.yml": [
        { conclusion: "failure", url: "u1" },
        { conclusion: "failure", url: "u2" },
        { conclusion: "failure", url: "u3" },
      ],
      "healthy.yml": [
        { conclusion: "success", url: "u1" },
        { conclusion: "success", url: "u2" },
        { conclusion: "success", url: "u3" },
      ],
    };
    const created = [];

    const results = runScheduledWorkflowHealthCheck({
      workflows,
      threshold: 3,
      getRuns: (name) => runsByWorkflow[name],
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: (title, body, labels) => {
        created.push({ title, body, labels });
        return 42;
      },
    });

    expect(created).toHaveLength(1);
    expect(created[0].title).toBe("ci-fix: release.yml has failed 3 consecutive scheduled runs");
    expect(created[0].labels).toEqual(["ci-fix", COORDINATION_LABELS.READY]);
    expect(results).toEqual([
      { workflow: "release.yml", status: "failing-streak", action: "create", issueNumber: 42 },
      { workflow: "healthy.yml", status: "healthy" },
    ]);
  });

  it("skips filing a duplicate when an open issue already tracks the streak", () => {
    const workflows = [{ name: "release.yml", path: ".github/workflows/release.yml" }];
    const runs = [
      { conclusion: "failure", url: "u1" },
      { conclusion: "failure", url: "u2" },
      { conclusion: "failure", url: "u3" },
    ];
    let createCalled = false;

    const results = runScheduledWorkflowHealthCheck({
      workflows,
      threshold: 3,
      getRuns: () => runs,
      searchCiFixIssues: () => [
        { number: 7, title: "ci-fix: release.yml has failed 3 consecutive scheduled runs" },
      ],
      getIssueState: () => "open",
      createIssue: () => {
        createCalled = true;
        return 999;
      },
    });

    expect(createCalled).toBe(false);
    expect(results).toEqual([
      { workflow: "release.yml", status: "failing-streak", action: "skip", issueNumber: 7 },
    ]);
  });

  it("does not report insufficient-history as failing and never creates an issue for it", () => {
    const workflows = [{ name: "new.yml", path: ".github/workflows/new.yml" }];
    let createCalled = false;

    const results = runScheduledWorkflowHealthCheck({
      workflows,
      threshold: 3,
      getRuns: () => [{ conclusion: "failure", url: "u1" }],
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: () => {
        createCalled = true;
        return 1;
      },
    });

    expect(createCalled).toBe(false);
    expect(results).toEqual([{ workflow: "new.yml", status: "insufficient-history" }]);
  });
});

describe("runScheduledWorkflowHealthCheck — awaiting-rerun", () => {
  const STALE_FAILURES = [
    { conclusion: "failure", url: "u1", createdAt: "2026-08-10T09:00:00Z" },
    { conclusion: "failure", url: "u2", createdAt: "2026-08-03T09:00:00Z" },
    { conclusion: "failure", url: "u3", createdAt: "2026-07-27T09:00:00Z" },
  ];
  const WORKFLOW = { name: "chaos-agent.yml", path: ".github/workflows/chaos-agent.yml" };

  it("files no issue for a workflow whose failures all predate its last change", () => {
    const created = [];
    const results = runScheduledWorkflowHealthCheck({
      workflows: [WORKFLOW],
      getRuns: () => STALE_FAILURES,
      threshold: 3,
      createIssue: (title) => {
        created.push(title);
        return 1;
      },
      getWorkflowModifiedAt: () => "2026-08-15T05:56:20Z",
    });

    expect(created).toEqual([]);
    expect(results).toEqual([{ workflow: "chaos-agent.yml", status: "awaiting-rerun" }]);
  });

  it("logs the suppression rather than dropping it silently", () => {
    const logs = [];
    runScheduledWorkflowHealthCheck({
      workflows: [WORKFLOW],
      getRuns: () => STALE_FAILURES,
      threshold: 3,
      createIssue: () => 1,
      getWorkflowModifiedAt: () => "2026-08-15T05:56:20Z",
      log: (msg) => logs.push(msg),
    });

    expect(logs.some((m) => m.includes("awaiting a post-change run"))).toBe(true);
  });

  it("still files when a failing run postdates the change", () => {
    const created = [];
    runScheduledWorkflowHealthCheck({
      workflows: [WORKFLOW],
      getRuns: () => [
        { conclusion: "failure", url: "u1", createdAt: "2026-08-20T09:00:00Z" },
        { conclusion: "failure", url: "u2", createdAt: "2026-08-13T09:00:00Z" },
        { conclusion: "failure", url: "u3", createdAt: "2026-08-06T09:00:00Z" },
      ],
      threshold: 3,
      createIssue: (title) => {
        created.push(title);
        return 7;
      },
      getWorkflowModifiedAt: () => "2026-08-15T05:56:20Z",
    });

    expect(created).toHaveLength(1);
  });
});

// The scheduled arm fetches `--event schedule` only, and its one
// false-positive guard (`allFailuresPrecede`) compares failures against the
// WORKFLOW FILE's mtime. A scheduled workflow broken by a change elsewhere,
// fixed elsewhere, and then verified by a manual `workflow_dispatch` re-run
// therefore shows no remediation signal at all: the file never changed, and
// the successful dispatch run is filtered out of the window.
//
// Live episode, 2026-12-11 (`Release`, `.github/workflows/release.yml`):
// scheduled runs failed at 16:48Z 12-09, 06:53Z 12-10 and 00:13Z 12-11 on a
// mixed changeset; PR #11745 fixed it at 01:39:18Z; a `workflow_dispatch` run
// succeeded at 02:54:12Z. At ~15:10Z the detector still read `failing-streak`
// and reopened #11746 — 13h31m after the fix, 12h16m after a green run proved
// it. The window closes only on the next SCHEDULED run, which for a monthly
// workflow (`changelog`, `cors-audit`, `dependency-freshness`, `audit-scout`,
// `reflection-review`) is up to a month of reopening a `ready` ci-fix issue
// against an already-fixed bug.
describe("newestRemediatingSuccessAt", () => {
  it("returns the newest qualifying success regardless of list order", () => {
    expect(
      newestRemediatingSuccessAt([
        { conclusion: "failure", createdAt: "2026-12-11T00:13:31Z", event: "schedule" },
        { conclusion: "success", createdAt: "2026-12-09T02:38:51Z", event: "schedule" },
        { conclusion: "success", createdAt: "2026-12-11T02:54:12Z", event: "workflow_dispatch" },
      ])
    ).toBe("2026-12-11T02:54:12Z");
  });

  it("ignores non-success conclusions", () => {
    expect(
      newestRemediatingSuccessAt([
        { conclusion: "failure", createdAt: "2026-12-11T00:13:31Z", event: "schedule" },
        { conclusion: "cancelled", createdAt: "2026-12-11T01:00:00Z", event: "schedule" },
        { conclusion: "skipped", createdAt: "2026-12-11T02:00:00Z", event: "schedule" },
      ])
    ).toBeUndefined();
  });

  // The regression this allowlist exists to prevent. `codeql.yml` carries a
  // weekly `schedule` AND `pull_request`; measured live 2026-12-11, its newest
  // 8 runs of any event were all `pull_request`, 7 of them successes, landing
  // several times an hour. Accepting those would make
  // `ci-fix: CodeQL has failed 3 consecutive scheduled runs` unfileable
  // forever — and they are not the same work, since the PR matrix is narrowed
  // to the languages the diff touches (`scripts/codeql-language-scope.mjs`)
  // while the weekly run analyses all of them.
  it("ignores a success from an event that does not re-run the scheduled work", () => {
    expect(
      newestRemediatingSuccessAt([
        { conclusion: "success", createdAt: "2026-12-11T15:29:58Z", event: "pull_request" },
        { conclusion: "success", createdAt: "2026-12-11T13:34:42Z", event: "pull_request" },
        { conclusion: "success", createdAt: "2026-12-11T13:37:42Z", event: "workflow_run" },
        { conclusion: "success", createdAt: "2026-12-11T10:03:30Z", event: "push" },
      ])
    ).toBeUndefined();
  });

  it("picks the qualifying success out of a window dominated by other events", () => {
    expect(
      newestRemediatingSuccessAt([
        { conclusion: "success", createdAt: "2026-12-11T15:29:58Z", event: "pull_request" },
        { conclusion: "success", createdAt: "2026-12-11T02:54:12Z", event: "workflow_dispatch" },
        { conclusion: "success", createdAt: "2026-12-11T13:34:42Z", event: "pull_request" },
      ])
    ).toBe("2026-12-11T02:54:12Z");
  });

  // A run with no `event` cannot be identified, so it must not clear a streak.
  // `@mbe/gh-client`'s REST mapper did not map `event` before this change, and
  // the fail-open direction is what kept that from silently suppressing.
  it("ignores a success whose event is missing", () => {
    expect(
      newestRemediatingSuccessAt([{ conclusion: "success", createdAt: "2026-12-11T02:54:12Z" }])
    ).toBeUndefined();
  });

  it("accepts only schedule and workflow_dispatch", () => {
    expect([...REMEDIATION_SUCCESS_EVENTS].sort()).toEqual(["schedule", "workflow_dispatch"]);
  });

  it("returns undefined for no runs, no successes, or unparseable timestamps", () => {
    expect(newestRemediatingSuccessAt([])).toBeUndefined();
    expect(newestRemediatingSuccessAt(undefined)).toBeUndefined();
    expect(
      newestRemediatingSuccessAt([{ conclusion: "success", event: "schedule" }])
    ).toBeUndefined();
    expect(
      newestRemediatingSuccessAt([
        { conclusion: "success", createdAt: "not-a-date", event: "schedule" },
      ])
    ).toBeUndefined();
  });
});

describe("successPostdatesFailures", () => {
  const RELEASE_FAILURES = [
    { conclusion: "failure", url: "u1", createdAt: "2026-12-11T00:13:31Z" },
    { conclusion: "failure", url: "u2", createdAt: "2026-12-10T06:53:54Z" },
    { conclusion: "failure", url: "u3", createdAt: "2026-12-09T16:48:15Z" },
  ];

  it("is true when a success is newer than every failing run", () => {
    expect(successPostdatesFailures(RELEASE_FAILURES, "2026-12-11T02:54:12Z")).toBe(true);
  });

  it("is false when the newest failure postdates the success", () => {
    expect(successPostdatesFailures(RELEASE_FAILURES, "2026-12-10T12:00:00Z")).toBe(false);
  });

  // Fails open in every direction the comparison cannot be made: a noisy
  // detection is recoverable, a silently suppressed one is not. Same rule as
  // `allFailuresPrecede` above.
  it("is false when the comparison cannot be made", () => {
    expect(successPostdatesFailures(RELEASE_FAILURES, undefined)).toBe(false);
    expect(successPostdatesFailures(RELEASE_FAILURES, "not-a-date")).toBe(false);
    expect(successPostdatesFailures([], "2026-12-11T02:54:12Z")).toBe(false);
    expect(successPostdatesFailures(undefined, "2026-12-11T02:54:12Z")).toBe(false);
    expect(
      successPostdatesFailures(
        [...RELEASE_FAILURES, { conclusion: "failure", url: "u4" }],
        "2026-12-11T02:54:12Z"
      )
    ).toBe(false);
  });

  // A tie is not evidence the success came after, so the comparison is strict.
  // Pins `<` against `<=`, which no other case here distinguishes.
  it("is false when the success lands in the same second as the newest failure", () => {
    expect(successPostdatesFailures(RELEASE_FAILURES, "2026-12-11T00:13:31Z")).toBe(false);
  });
});

describe("runScheduledWorkflowHealthCheck — recovered (a remediating success after the streak)", () => {
  const RELEASE = { name: "Release", path: ".github/workflows/release.yml", file: "release.yml" };
  const SCHEDULED_FAILURES = [
    { conclusion: "failure", url: "u1", createdAt: "2026-12-11T00:13:31Z" },
    { conclusion: "failure", url: "u2", createdAt: "2026-12-10T06:53:54Z" },
    { conclusion: "failure", url: "u3", createdAt: "2026-12-09T16:48:15Z" },
  ];

  it("files no issue when a remediating run succeeded after the whole streak", () => {
    const created = [];
    const reopened = [];
    const results = runScheduledWorkflowHealthCheck({
      workflows: [RELEASE],
      getRuns: () => SCHEDULED_FAILURES,
      threshold: 3,
      createIssue: (title) => {
        created.push(title);
        return 1;
      },
      reopenIssue: (n) => reopened.push(n),
      getLatestSuccessAt: () => "2026-12-11T02:54:12Z",
    });

    expect(created).toEqual([]);
    expect(reopened).toEqual([]);
    expect(results).toEqual([{ workflow: "Release", status: "recovered" }]);
  });

  it("logs the suppression rather than dropping it silently", () => {
    const logs = [];
    runScheduledWorkflowHealthCheck({
      workflows: [RELEASE],
      getRuns: () => SCHEDULED_FAILURES,
      threshold: 3,
      createIssue: () => 1,
      getLatestSuccessAt: () => "2026-12-11T02:54:12Z",
      log: (msg) => logs.push(msg),
    });

    expect(logs.some((m) => m.includes("2026-12-11T02:54:12Z"))).toBe(true);
    expect(logs.some((m) => m.includes("succeeded after"))).toBe(true);
  });

  it("still files when the newest failure postdates the last success (#4286/#4289 must survive)", () => {
    const created = [];
    runScheduledWorkflowHealthCheck({
      workflows: [RELEASE],
      getRuns: () => SCHEDULED_FAILURES,
      threshold: 3,
      createIssue: (title) => {
        created.push(title);
        return 7;
      },
      getLatestSuccessAt: () => "2026-12-09T02:38:51Z",
    });

    expect(created).toHaveLength(1);
  });

  // The extra fetch is only worth making for a workflow that would otherwise
  // be filed, and only the scheduled arm needs it: the deploy and main-push
  // arms already window over runs the success would sit inside, so a newer
  // success breaks their streak before any guard runs.
  it("asks for the latest success only for a workflow that would be filed", () => {
    const asked = [];
    runScheduledWorkflowHealthCheck({
      workflows: [
        { name: "Healthy", path: ".github/workflows/healthy.yml", file: "healthy.yml" },
        RELEASE,
      ],
      getRuns: (ref) =>
        ref === "healthy.yml"
          ? [
              { conclusion: "success", url: "h1", createdAt: "2026-12-11T00:00:00Z" },
              { conclusion: "success", url: "h2", createdAt: "2026-12-10T00:00:00Z" },
              { conclusion: "success", url: "h3", createdAt: "2026-12-09T00:00:00Z" },
            ]
          : SCHEDULED_FAILURES,
      threshold: 3,
      createIssue: () => 1,
      getLatestSuccessAt: (ref) => {
        asked.push(ref);
        return "2026-12-11T02:54:12Z";
      },
    });

    expect(asked).toEqual(["release.yml"]);
  });

  it("keeps filing when no getLatestSuccessAt is injected", () => {
    const created = [];
    runScheduledWorkflowHealthCheck({
      workflows: [RELEASE],
      getRuns: () => SCHEDULED_FAILURES,
      threshold: 3,
      createIssue: (title) => {
        created.push(title);
        return 7;
      },
    });

    expect(created).toHaveLength(1);
  });

  // `--status` is not emulated by @mbe/gh-client's REST fallback (only
  // --workflow/--limit/--json/--branch/--commit are), so a `--status success`
  // fetch would silently return the newest run of ANY status in every cloud
  // session and claim it as a success. The success must be picked
  // client-side from an unfiltered fetch instead.
  it("builds a latest-success fetch out of only REST-emulated flags", () => {
    const args = latestSuccessRunArgs("release.yml", 3);
    expect(args).not.toContain("--status");
    expect(args).not.toContain("--event");
    expect(args).toContain("--workflow");
    expect(args).toContain("release.yml");
    expect(args).toContain("--json");
  });

  // The narrowing to remediating events cannot be pushed into the query (no
  // `--event` on this fetch), so `event` must come back in the payload or
  // `newestRemediatingSuccessAt` can never qualify a run.
  it("requests the event field, since the narrowing happens client-side", () => {
    expect(latestSuccessRunArgs("release.yml", 3).at(-1)).toContain("event");
  });
});

// resolveWorkflowModifiedAt — injectable exec. `git log -1 -- <path>` is
// never trusted in a shallow clone (#4502: a depth-1 checkout must not
// masquerade as a real per-file timestamp), so the date is read from the
// GitHub API instead. Without that fallback the `awaiting-rerun` guard is
// structurally dead wherever the checkout is shallow — every cloud routine
// session — and a workflow that was already fixed is filed as a `ci-fix` /
// `ready` streak anyway (#10130: Generate Changelog, whose only failing run
// 2026-11-01T15:57Z predates its fix commit b0f7f0e, 2026-11-02T04:17Z).
describe("resolveWorkflowModifiedAt", () => {
  it("falls back to the GitHub API for the file's newest commit date when the repo is shallow", () => {
    const calls = [];
    const exec = (cmd, args) => {
      calls.push([cmd, args]);
      if (args.includes("--is-shallow-repository")) return "true\n";
      if (cmd === "git") throw new Error("git log should never be called on a shallow repo");
      return JSON.stringify([{ commit: { committer: { date: "2026-11-02T04:17:01Z" } } }]);
    };

    expect(resolveWorkflowModifiedAt(".github/workflows/changelog.yml", { exec })).toBe(
      "2026-11-02T04:17:01Z"
    );

    // #4502 pinned mechanically, not via a throw: the outer catch plus the API
    // fallback would swallow an illegal `git log`, so a mutant that consulted
    // git before the shallow check would still return the right date and stay
    // green. Only a negative assertion catches it.
    expect(calls.filter(([cmd, args]) => cmd === "git" && args.includes("log"))).toHaveLength(0);

    // The fallback asks the API for exactly that path's newest commit.
    const api = calls.find(([cmd]) => cmd === "gh");
    expect(api).toBeDefined();
    expect(api[1][0]).toBe("api");
    expect(api[1][1]).toContain("/commits?path=.github/workflows/changelog.yml");
    expect(api[1][1]).toContain("per_page=1");
  });

  it("returns undefined without consulting git log when the repo is shallow and the API cannot answer", () => {
    const exec = (cmd, args) => {
      if (args.includes("--is-shallow-repository")) return "true\n";
      if (cmd === "git") throw new Error("git log should never be called on a shallow repo");
      throw new Error("gh: not found");
    };
    expect(
      resolveWorkflowModifiedAt(".github/workflows/chaos-agent.yml", { exec })
    ).toBeUndefined();
  });

  it("returns undefined when the API reports no commits for the path", () => {
    const exec = (cmd, args) => {
      if (args.includes("--is-shallow-repository")) return "true\n";
      if (cmd === "git") throw new Error("git log should never be called on a shallow repo");
      return "[]";
    };
    expect(
      resolveWorkflowModifiedAt(".github/workflows/chaos-agent.yml", { exec })
    ).toBeUndefined();
  });

  it("returns undefined when the API response is not parseable JSON", () => {
    const exec = (cmd, args) => {
      if (args.includes("--is-shallow-repository")) return "true\n";
      if (cmd === "git") throw new Error("git log should never be called on a shallow repo");
      return "<html>502 Bad Gateway</html>";
    };
    expect(
      resolveWorkflowModifiedAt(".github/workflows/chaos-agent.yml", { exec })
    ).toBeUndefined();
  });

  // The branch whose failure would SUPPRESS a genuine streak: a truthy
  // non-string date flowing into `Date.parse`. GitHub omits `committer.date`
  // on some unverified/ghost-author commits, so this is a real response shape.
  it("returns undefined when the API returns a commit with no committer date", () => {
    const exec = () => JSON.stringify([{ commit: { committer: {} } }]);
    expect(
      resolveWorkflowModifiedAtViaApi(".github/workflows/chaos-agent.yml", { exec })
    ).toBeUndefined();
  });

  it("returns undefined when the API returns a non-array body", () => {
    const exec = () => JSON.stringify({ message: "Not Found" });
    expect(
      resolveWorkflowModifiedAtViaApi(".github/workflows/chaos-agent.yml", { exec })
    ).toBeUndefined();
  });

  it("prefers git log over the API when the repo has full history", () => {
    const exec = (cmd, args) => {
      if (args.includes("--is-shallow-repository")) return "false\n";
      if (cmd === "gh") throw new Error("the API must not be consulted with full history");
      return "2026-08-01T00:00:00+00:00\n";
    };
    expect(resolveWorkflowModifiedAt(".github/workflows/chaos-agent.yml", { exec })).toBe(
      "2026-08-01T00:00:00+00:00"
    );
  });

  it("returns the per-file committer date when the repo is not shallow", () => {
    const exec = (_cmd, args) => {
      if (args.includes("--is-shallow-repository")) return "false\n";
      return "2026-08-01T00:00:00+00:00\n";
    };
    expect(resolveWorkflowModifiedAt(".github/workflows/chaos-agent.yml", { exec })).toBe(
      "2026-08-01T00:00:00+00:00"
    );
  });

  it("returns undefined when neither git nor the API is available", () => {
    const exec = () => {
      throw new Error("git not available");
    };
    expect(
      resolveWorkflowModifiedAt(".github/workflows/chaos-agent.yml", { exec })
    ).toBeUndefined();
  });

  it("falls back to the API when git itself is unavailable", () => {
    const exec = (cmd) => {
      if (cmd === "git") throw new Error("git not available");
      return JSON.stringify([{ commit: { committer: { date: "2026-11-02T04:17:01Z" } } }]);
    };
    expect(resolveWorkflowModifiedAt(".github/workflows/chaos-agent.yml", { exec })).toBe(
      "2026-11-02T04:17:01Z"
    );
  });
});

// #5343: a deploy workflow (pulumi-up.yml, deploy-services.yml,
// deploy-static.yml) triggers on push/workflow_run/workflow_dispatch, never
// schedule — findScheduledWorkflows()/hasScheduleTrigger() structurally
// cannot see it, so it can fail every run indefinitely with no detector
// noticing (pulumi-up.yml: 40 consecutive failures, 09-09 -> 09-13). This
// enumerates that fixed, explicit set directly, regardless of trigger.
describe("findDeployWorkflows", () => {
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "deploy-workflows-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("finds only the explicitly-named deploy workflow files, sorted by file name", () => {
    writeFileSync(
      join(dir, "pulumi-up.yml"),
      `name: Pulumi Deploy\non:\n  push:\n    branches: [main]\n  workflow_run:\n    workflows: ["Deploy Static Sites"]\n  workflow_dispatch:\n`
    );
    writeFileSync(
      join(dir, "deploy-services.yml"),
      `name: Deploy Services\non:\n  push:\n    branches: [main]\n`
    );
    writeFileSync(
      join(dir, "deploy-static.yml"),
      `name: Deploy Static Sites\non:\n  push:\n    branches: [main]\n  workflow_dispatch:\n`
    );

    const result = findDeployWorkflows(dir);
    expect(result).toEqual([
      {
        name: "Deploy Services",
        file: "deploy-services.yml",
        path: ".github/workflows/deploy-services.yml",
      },
      {
        name: "Deploy Static Sites",
        file: "deploy-static.yml",
        path: ".github/workflows/deploy-static.yml",
      },
      { name: "Pulumi Deploy", file: "pulumi-up.yml", path: ".github/workflows/pulumi-up.yml" },
    ]);
  });

  it("is an explicit list, not a glob — a similarly-named file is never picked up", () => {
    // rialto-web-e2e.yml precedent (gotchas.md § Build / pnpm / turbo): a glob
    // fails silently in either direction. `pulumi-preview.yml` and
    // `pulumi-r2-checksum-validation.yml` are real, unrelated workflow files
    // that share the `pulumi-` prefix with `pulumi-up.yml` — neither must
    // ever be swept in by name-matching.
    writeFileSync(join(dir, "pulumi-up.yml"), `name: Pulumi Deploy\non:\n  push:\n`);
    writeFileSync(join(dir, "pulumi-preview.yml"), `name: Pulumi Preview\non:\n  push:\n`);
    writeFileSync(
      join(dir, "pulumi-r2-checksum-validation.yml"),
      `name: Pulumi R2 Checksum Validation\non:\n  workflow_dispatch:\n`
    );

    const result = findDeployWorkflows(dir);
    expect(result).toEqual([
      { name: "Pulumi Deploy", file: "pulumi-up.yml", path: ".github/workflows/pulumi-up.yml" },
    ]);
  });

  it("skips a listed deploy workflow file that does not exist on disk", () => {
    writeFileSync(
      join(dir, "deploy-static.yml"),
      `name: Deploy Static Sites\non:\n  push:\n    branches: [main]\n`
    );
    const result = findDeployWorkflows(dir);
    expect(result).toEqual([
      {
        name: "Deploy Static Sites",
        file: "deploy-static.yml",
        path: ".github/workflows/deploy-static.yml",
      },
    ]);
  });

  it("carries the real repo's three deploy workflow files", () => {
    expect(DEPLOY_WORKFLOW_FILES).toEqual([
      "deploy-services.yml",
      "deploy-static.yml",
      "pulumi-up.yml",
    ]);
  });

  // #8394: `findListedWorkflows()` filters to files that exist, so a renamed
  // or deleted deploy workflow silently drops out of the watched set instead
  // of failing anything — the same gap #7601 closed for the main-push arm.
  it("every listed file exists in the real repo", () => {
    const real = findDeployWorkflows(join(import.meta.dirname, "..", "..", ".github", "workflows"));
    expect(real.map((w) => w.file)).toEqual([...DEPLOY_WORKFLOW_FILES].sort());
  });
});

// #8394: deploy-arm completeness guard, mirroring `findUnwatchedMainPushWorkflows`
// (#8393/#7601) for `DEPLOY_WORKFLOW_FILES`. Unlike the main-push arm, deploy-arm
// membership cannot be derived from trigger shape (deploy workflows share
// push/workflow_run/workflow_dispatch with ordinary CI workflows) -- the deploy
// *command* is the only discriminating signal, and real deploy workflows never
// spell it as a literal, unpinned string: `deploy-static.yml` invokes
// `wrangler@3.114.17 deploy` (version-pinned), and `pulumi-up.yml` deploys
// through `pulumi/actions` with `command: up`, not a shell `pulumi up`.
describe("deploy workflow arm completeness (#8394)", () => {
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "deploy-watch-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("exempts only preview-deploy.yml, and states a reason for it", () => {
    expect(Object.keys(DEPLOY_WATCH_EXEMPT_FILES)).toEqual(["preview-deploy.yml"]);
    expect(DEPLOY_WATCH_EXEMPT_FILES["preview-deploy.yml"]).toMatch(/pull_request/);
  });

  it("recognizes a version-pinned wrangler deploy command", () => {
    expect(
      looksLikeDeployWorkflow(
        "on:\n  push:\n    branches: [main]\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx wrangler@3.114.17 deploy --config apps/x/wrangler.toml\n"
      )
    ).toBe(true);
  });

  it("recognizes doctl apps create-deployment", () => {
    expect(
      looksLikeDeployWorkflow(
        'on:\n  push:\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - run: doctl apps create-deployment "$APP_ID" --wait\n'
      )
    ).toBe(true);
  });

  it("recognizes a pulumi/actions step whose command is up", () => {
    expect(
      looksLikeDeployWorkflow(
        "on:\n  push:\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: pulumi/actions@v7\n        with:\n          command: up\n"
      )
    ).toBe(true);
  });

  // pulumi-preview.yml and pulumi-r2-checksum-validation.yml both use
  // `pulumi/actions`, but with `command: preview` or `refresh` -- neither
  // mutates production, so neither must read as a deploy.
  it("does not treat a pulumi/actions preview or refresh as a deploy", () => {
    expect(
      looksLikeDeployWorkflow(
        "on:\n  push:\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: pulumi/actions@v7\n        with:\n          command: preview\n"
      )
    ).toBe(false);
    expect(
      looksLikeDeployWorkflow(
        "on:\n  push:\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: pulumi/actions@v7\n        with:\n          command: refresh\n"
      )
    ).toBe(false);
  });

  it("does not treat a wrangler rollback as a deploy", () => {
    expect(
      looksLikeDeployWorkflow(
        "on:\n  push:\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx wrangler@3.114.17 rollback --name x\n"
      )
    ).toBe(false);
  });

  it("does not treat an ordinary build/test workflow as a deploy", () => {
    expect(
      looksLikeDeployWorkflow(
        "on:\n  push:\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm build\n      - run: pnpm test\n"
      )
    ).toBe(false);
  });

  it("reports a workflow that performs a deploy and is listed in neither set", () => {
    writeFileSync(
      join(dir, "stray-deploy.yml"),
      "name: Stray Deploy\non:\n  push:\n    branches: [main]\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - run: doctl apps create-deployment stray --wait\n"
    );
    expect(findUnwatchedDeployWorkflows(dir)).toEqual([
      {
        name: "Stray Deploy",
        file: "stray-deploy.yml",
        path: ".github/workflows/stray-deploy.yml",
      },
    ]);
  });

  it("does not report listed, exempt, or non-deploy workflows", () => {
    writeFileSync(
      join(dir, "deploy-static.yml"),
      "name: Deploy Static\non:\n  push:\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx wrangler@3.114.17 deploy\n"
    );
    writeFileSync(
      join(dir, "preview-deploy.yml"),
      "name: Preview Deploy\non:\n  pull_request:\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx wrangler@3.114.17 deploy\n"
    );
    writeFileSync(
      join(dir, "ci.yml"),
      "name: CI\non:\n  push:\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm test\n"
    );
    expect(findUnwatchedDeployWorkflows(dir)).toEqual([]);
  });

  it("watches or exempts every deploy workflow in the real repo (#8394)", () => {
    const workflowsDir = join(import.meta.dirname, "..", "..", ".github", "workflows");
    expect(findUnwatchedDeployWorkflows(workflowsDir)).toEqual([]);
  });
});

describe("buildDeployFailureTitle / buildScheduledFailureTitle wording", () => {
  it("never claims 'scheduled runs' for a deploy-workflow finding", () => {
    const title = buildDeployFailureTitle("pulumi-up.yml", 40);
    expect(title).toBe("ci-fix: pulumi-up.yml has failed 40 consecutive runs");
    expect(title).not.toContain("scheduled");
  });

  it("round-trips a deploy-workflow title through extractWorkflowNameFromIssueTitle", () => {
    const title = buildDeployFailureTitle("pulumi-up.yml", 40);
    expect(extractWorkflowNameFromIssueTitle({ title })).toBe("pulumi-up.yml");
  });

  it("keeps the scheduled title wording unchanged (criterion 2 — no behavior change)", () => {
    expect(buildScheduledFailureTitle("release.yml", 3)).toBe(
      "ci-fix: release.yml has failed 3 consecutive scheduled runs"
    );
  });

  it("does not cross-match a scheduled title against the deploy dedupe key, or vice versa", () => {
    const candidates = [
      { number: 1, title: buildScheduledFailureTitle("release.yml", 3) },
      { number: 2, title: buildDeployFailureTitle("pulumi-up.yml", 40) },
    ];
    const names = candidates.map((issue) => extractWorkflowNameFromIssueTitle(issue));
    expect(names).toEqual(["release.yml", "pulumi-up.yml"]);
  });
});

describe("buildDeployFailureBody", () => {
  it("does not claim 'scheduled' for a deploy-workflow finding", () => {
    const body = buildDeployFailureBody({
      workflowPath: ".github/workflows/pulumi-up.yml",
      streak: 40,
      runs: [{ url: "https://github.com/x/y/actions/runs/1" }],
    });
    expect(body).toContain(".github/workflows/pulumi-up.yml");
    expect(body).toContain("40 consecutive");
    expect(body).not.toContain("scheduled");
  });
});

describe("runScheduledWorkflowHealthCheck — deploy workflows (no schedule trigger)", () => {
  it("flags a deploy workflow with an N-run failure streak sourced entirely from push/workflow_run events", () => {
    const workflows = [
      { name: "pulumi-up.yml", path: ".github/workflows/pulumi-up.yml", kind: "deploy" },
    ];
    const runs = [
      { conclusion: "failure", url: "u1", event: "push" },
      { conclusion: "failure", url: "u2", event: "workflow_run" },
      { conclusion: "failure", url: "u3", event: "push" },
    ];
    const created = [];

    const results = runScheduledWorkflowHealthCheck({
      workflows,
      threshold: 3,
      getRuns: () => runs,
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: (title, body) => {
        created.push({ title, body });
        return 101;
      },
    });

    expect(created).toHaveLength(1);
    expect(created[0].title).toBe("ci-fix: pulumi-up.yml has failed 3 consecutive runs");
    expect(created[0].title).not.toContain("scheduled");
    expect(results).toEqual([
      { workflow: "pulumi-up.yml", status: "failing-streak", action: "create", issueNumber: 101 },
    ]);
  });

  it("counts a mixed-event run history correctly, cancelled excluded from the streak", () => {
    const workflows = [
      {
        name: "deploy-services.yml",
        path: ".github/workflows/deploy-services.yml",
        kind: "deploy",
      },
    ];
    // Newest-first: push, cancelled (excluded, doesn't break the streak),
    // workflow_run, workflow_dispatch — three real failures once the
    // cancelled run is filtered out.
    const runs = [
      { conclusion: "failure", url: "u1", event: "push" },
      { conclusion: "cancelled", url: "u2", event: "push" },
      { conclusion: "failure", url: "u3", event: "workflow_run" },
      { conclusion: "failure", url: "u4", event: "workflow_dispatch" },
    ];
    let createCalled = false;

    const results = runScheduledWorkflowHealthCheck({
      workflows,
      threshold: 3,
      getRuns: () => runs,
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: () => {
        createCalled = true;
        return 202;
      },
    });

    expect(createCalled).toBe(true);
    expect(results[0].status).toBe("failing-streak");
  });

  it("does not flag a green deploy workflow", () => {
    const workflows = [
      { name: "deploy-static.yml", path: ".github/workflows/deploy-static.yml", kind: "deploy" },
    ];
    const runs = [
      { conclusion: "success", url: "u1", event: "push" },
      { conclusion: "success", url: "u2", event: "push" },
      { conclusion: "success", url: "u3", event: "workflow_dispatch" },
    ];
    let createCalled = false;

    const results = runScheduledWorkflowHealthCheck({
      workflows,
      threshold: 3,
      getRuns: () => runs,
      createIssue: () => {
        createCalled = true;
        return 1;
      },
    });

    expect(createCalled).toBe(false);
    expect(results).toEqual([{ workflow: "deploy-static.yml", status: "healthy" }]);
  });

  // Regression test against the real data (#5343): pulumi-up.yml's actual
  // 09-09T17:05Z -> 09-13T06:22Z run history — 40 failures, 6 cancelled, 0
  // successes, every run's event either "push" or "workflow_run", never
  // "schedule". Before this fix, no code path could ever evaluate this
  // workflow for a streak at all — this test must fail on the pre-fix code
  // (findScheduledWorkflows-only enumeration + event=="schedule" filtering)
  // and pass once pulumi-up.yml is enumerated via findDeployWorkflows and
  // evaluated regardless of event.
  it("flags pulumi-up.yml's real 40-failure/6-cancelled run history (09-09 -> 09-13)", () => {
    const PULUMI_UP_REAL_HISTORY = Array.from({ length: 46 }, (_, i) => {
      const isCancelled = i >= 40; // 6 cancelled runs, older than the 40 failures
      return {
        conclusion: isCancelled ? "cancelled" : "failure",
        url: `https://github.com/mattbutlerengineering/mattbutlerengineering/actions/runs/${1399 + i}`,
        event: i % 2 === 0 ? "push" : "workflow_run",
        createdAt: isCancelled ? "2026-09-09T17:05:00Z" : "2026-09-13T06:22:00Z",
      };
    });
    expect(PULUMI_UP_REAL_HISTORY.filter((r) => r.conclusion === "failure")).toHaveLength(40);
    expect(PULUMI_UP_REAL_HISTORY.filter((r) => r.conclusion === "cancelled")).toHaveLength(6);
    expect(
      PULUMI_UP_REAL_HISTORY.every((r) => r.event === "push" || r.event === "workflow_run")
    ).toBe(true);

    const workflows = [
      { name: "pulumi-up.yml", path: ".github/workflows/pulumi-up.yml", kind: "deploy" },
    ];
    const created = [];

    const results = runScheduledWorkflowHealthCheck({
      workflows,
      threshold: 3,
      getRuns: () => PULUMI_UP_REAL_HISTORY,
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: (title, body) => {
        created.push({ title, body });
        return 5344;
      },
    });

    expect(results[0].status).toBe("failing-streak");
    expect(created).toHaveLength(1);
    expect(created[0].title).toBe("ci-fix: pulumi-up.yml has failed 3 consecutive runs");
  });
});

// #5815: a failure-streak detector cannot see a workflow that never
// executed at all — routine-liveness.yml and scheduled-workflow-health.yml
// itself both silently skipped 09-22/09-23 with zero automated notice,
// because nothing asked "did a run happen", only "did recent runs fail".
describe("classifyRunRecency", () => {
  const HOUR_MS = 60 * 60 * 1000;
  const NOW = Date.parse("2026-09-27T08:00:00Z");

  it("reports fresh when the last run is well within the period", () => {
    const result = classifyRunRecency({
      lastRunAt: new Date(NOW - 2 * HOUR_MS).toISOString(),
      periodDays: 1,
      nowMs: NOW,
    });
    expect(result.status).toBe("fresh");
  });

  it("gives a 2-hourly cron a day of slack: GitHub drops runs for 15h+ (#11747)", () => {
    const at = (ageHours) =>
      classifyRunRecency({
        lastRunAt: new Date(NOW - ageHours * HOUR_MS).toISOString(),
        periodDays: 2 / 24,
        nowMs: NOW,
      }).status;
    expect(at(15.02)).toBe("fresh");
    expect(at(25)).toBe("overdue");
  });

  it("reports overdue when the last run is older than the period plus tolerance", () => {
    const result = classifyRunRecency({
      lastRunAt: new Date(NOW - 40 * HOUR_MS).toISOString(),
      periodDays: 1,
      nowMs: NOW,
    });
    expect(result.status).toBe("overdue");
  });

  it("tolerates the measured 5-7h GitHub scheduling delay: 6h late on a daily workflow is fine", () => {
    // #5815 evidence: every observed run of routine-liveness.yml and
    // scheduled-workflow-health.yml started 4h51m-6h54m after its scheduled
    // minute. A daily workflow (periodDays=1) whose last run was 30h ago
    // (24h period + 6h delay) must not read as overdue.
    const result = classifyRunRecency({
      lastRunAt: new Date(NOW - (24 + 6) * HOUR_MS).toISOString(),
      periodDays: 1,
      nowMs: NOW,
    });
    expect(result.status).toBe("fresh");
  });

  it("never-ran when there is no last-run timestamp at all", () => {
    expect(classifyRunRecency({ lastRunAt: null, periodDays: 1, nowMs: NOW }).status).toBe(
      "never-ran"
    );
    expect(classifyRunRecency({ lastRunAt: undefined, periodDays: 1, nowMs: NOW }).status).toBe(
      "never-ran"
    );
    expect(classifyRunRecency({ lastRunAt: "", periodDays: 1, nowMs: NOW }).status).toBe(
      "never-ran"
    );
  });

  it("fails closed to undeterminable on an unparseable lastRunAt — never reports fresh", () => {
    const result = classifyRunRecency({ lastRunAt: "not-a-date", periodDays: 1, nowMs: NOW });
    expect(result.status).toBe("undeterminable");
    expect(result.status).not.toBe("fresh");
  });

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["NaN", Number.NaN],
    ["missing", undefined],
  ])("fails closed to undeterminable on an invalid periodDays: %s", (_label, periodDays) => {
    const result = classifyRunRecency({
      lastRunAt: new Date(NOW - HOUR_MS).toISOString(),
      periodDays,
      nowMs: NOW,
    });
    expect(result.status).toBe("undeterminable");
  });

  it("never conflates undeterminable with fresh even when the run was recent", () => {
    // A recent-looking run with a broken period must not read as "fine".
    const result = classifyRunRecency({
      lastRunAt: new Date(NOW - HOUR_MS).toISOString(),
      periodDays: Number.NaN,
      nowMs: NOW,
    });
    expect(result.status).not.toBe("fresh");
  });

  it("regression: routine-liveness.yml's real 09-21 -> 09-23 gap reads as overdue", () => {
    // #5815 evidence: run_number 1 = 35616408240 (2026-09-21T15:04Z), the
    // next observed run (run_number 2) was 2026-09-24T13:31Z — 09-22 and
    // 09-23 were both missed. A check run at 09-23T09:00Z (the day it should
    // have run, and didn't) must read as overdue against the prior run.
    const result = classifyRunRecency({
      lastRunAt: "2026-09-21T15:04:00Z",
      periodDays: 1,
      nowMs: Date.parse("2026-09-23T09:00:00Z"),
    });
    expect(result.status).toBe("overdue");
  });

  it("respects an injected toleranceHours instead of the default", () => {
    // 20h ago is well inside the DEFAULT_OVERDUE_TOLERANCE_HOURS budget (36h)
    // but outside a 1h-tolerance budget (25h) — proves the parameter is
    // actually used, not just accepted and ignored.
    const result = classifyRunRecency({
      lastRunAt: new Date(NOW - 20 * HOUR_MS).toISOString(),
      periodDays: 1,
      nowMs: NOW,
      toleranceHours: 1,
    });
    expect(result.status).toBe("fresh");

    const strict = classifyRunRecency({
      lastRunAt: new Date(NOW - 30 * HOUR_MS).toISOString(),
      periodDays: 1,
      nowMs: NOW,
      toleranceHours: 1,
    });
    expect(strict.status).toBe("overdue");
  });

  it("DEFAULT_OVERDUE_TOLERANCE_HOURS comfortably exceeds the measured delay ceiling (6h54m)", () => {
    expect(DEFAULT_OVERDUE_TOLERANCE_HOURS).toBeGreaterThan(7);
  });

  // #12328: stale-human-blocked.yml's cron moved from Sunday to Saturday
  // 15:23 UTC on 2026-12-16. The last *schedule*-triggered run stayed stuck
  // at 2026-12-06 (the old cron's last firing) until the new cron's first
  // Saturday (2026-12-19), so every check in between read the file's own
  // 11-day-old evidence as overdue — even though the schedule itself hadn't
  // had a single chance to fire yet. `classifyScheduledWorkflowHealth`
  // already has this guard for the failing-streak axis
  // (`allFailuresPrecede`/`workflowModifiedAt`); the recency axis needs the
  // same one, so a cron edit doesn't get endlessly reopened while its first
  // scheduled occurrence is still in the future.
  describe("workflowModifiedAt (schedule-just-changed ordering)", () => {
    it("reports awaiting-rerun, not overdue, when the workflow file changed more recently than one full budget window ago", () => {
      const result = classifyRunRecency({
        lastRunAt: new Date(NOW - 40 * HOUR_MS).toISOString(),
        periodDays: 1,
        nowMs: NOW,
        workflowModifiedAt: new Date(NOW - 2 * HOUR_MS).toISOString(),
      });
      expect(result.status).toBe("awaiting-rerun");
    });

    it("still reports overdue when the workflow file change itself predates the budget window", () => {
      const result = classifyRunRecency({
        lastRunAt: new Date(NOW - 40 * HOUR_MS).toISOString(),
        periodDays: 1,
        nowMs: NOW,
        workflowModifiedAt: new Date(NOW - 365 * 24 * HOUR_MS).toISOString(),
      });
      expect(result.status).toBe("overdue");
    });

    it("keeps current behavior (overdue) when workflowModifiedAt is absent", () => {
      const result = classifyRunRecency({
        lastRunAt: new Date(NOW - 40 * HOUR_MS).toISOString(),
        periodDays: 1,
        nowMs: NOW,
      });
      expect(result.status).toBe("overdue");
    });

    it("keeps current behavior (overdue) when workflowModifiedAt is unparseable", () => {
      const result = classifyRunRecency({
        lastRunAt: new Date(NOW - 40 * HOUR_MS).toISOString(),
        periodDays: 1,
        nowMs: NOW,
        workflowModifiedAt: "not-a-date",
      });
      expect(result.status).toBe("overdue");
    });

    it("never reports awaiting-rerun for a workflow that is actually fresh", () => {
      const result = classifyRunRecency({
        lastRunAt: new Date(NOW - 2 * HOUR_MS).toISOString(),
        periodDays: 1,
        nowMs: NOW,
        workflowModifiedAt: new Date(NOW - 1 * HOUR_MS).toISOString(),
      });
      expect(result.status).toBe("fresh");
    });
  });
});

describe("extractScheduleCrons", () => {
  it("extracts a single cron expression from the on: schedule: block", () => {
    const source = `name: Foo\n\non:\n  schedule:\n    - cron: "10 8 * * *"\n  workflow_dispatch:\n\njobs:\n  x:\n    runs-on: ubuntu-latest\n`;
    expect(extractScheduleCrons(source)).toEqual(["10 8 * * *"]);
  });

  it("extracts multiple cron expressions", () => {
    const source = `name: Foo\n\non:\n  schedule:\n    - cron: "0 8 * * *"\n    - cron: "0 20 * * *"\n\njobs:\n  x:\n    runs-on: ubuntu-latest\n`;
    expect(extractScheduleCrons(source)).toEqual(["0 8 * * *", "0 20 * * *"]);
  });

  it("returns an empty array when there is no schedule trigger", () => {
    const source = `name: Foo\n\non:\n  push:\n    branches: [main]\n\njobs:\n  x:\n    runs-on: ubuntu-latest\n`;
    expect(extractScheduleCrons(source)).toEqual([]);
  });

  it("returns an empty array when there is no on: block at all", () => {
    expect(extractScheduleCrons("name: Foo\njobs:\n  x:\n    runs-on: ubuntu-latest\n")).toEqual(
      []
    );
  });
});

describe("estimateCronPeriodDays", () => {
  it("estimates 1 day for a fixed daily cron (min hour * * *)", () => {
    expect(estimateCronPeriodDays(["10 8 * * *"])).toBe(1);
  });

  it("estimates 7 days for a fixed day-of-week cron", () => {
    expect(estimateCronPeriodDays(["0 9 * * 1"])).toBe(7);
  });

  it("returns null for multiple cron entries (ambiguous combined period)", () => {
    expect(estimateCronPeriodDays(["0 8 * * *", "0 20 * * *"])).toBeNull();
  });

  it("returns null for no cron entries at all", () => {
    expect(estimateCronPeriodDays([])).toBeNull();
  });

  it("estimates 1/24 day for an hourly cron (min * * * *)", () => {
    expect(estimateCronPeriodDays(["17 * * * *"])).toBe(1 / 24);
  });

  it("estimates the step length for a step-hour cron", () => {
    expect(estimateCronPeriodDays(["0 */6 * * *"])).toBe(0.25);
    expect(estimateCronPeriodDays(["5 */2 * * *"])).toBe(2 / 24);
  });

  it("returns null for a sub-daily hour combined with a dow/dom/month constraint", () => {
    expect(estimateCronPeriodDays(["17 * * * 1"])).toBeNull();
    expect(estimateCronPeriodDays(["17 * 1 * *"])).toBeNull();
  });

  it("returns null for a list, range, or invalid-step hour", () => {
    expect(estimateCronPeriodDays(["0 1,13 * * *"])).toBeNull();
    expect(estimateCronPeriodDays(["0 8-17 * * *"])).toBeNull();
    expect(estimateCronPeriodDays(["0 */0 * * *"])).toBeNull();
    expect(estimateCronPeriodDays(["0 */24 * * *"])).toBeNull();
  });

  it("returns null for a wildcard minute", () => {
    expect(estimateCronPeriodDays(["* 8 * * *"])).toBeNull();
  });

  it("returns null when dom or month is constrained", () => {
    expect(estimateCronPeriodDays(["0 8 1 * *"])).toBeNull();
    expect(estimateCronPeriodDays(["0 8 * 1 *"])).toBeNull();
  });

  it("returns null for a malformed cron expression", () => {
    expect(estimateCronPeriodDays(["not a cron"])).toBeNull();
  });
});

describe("resolveWorkflowPeriodDays", () => {
  it("reads the workflow file and estimates its period", () => {
    const readFile = () => `name: Foo\non:\n  schedule:\n    - cron: "10 8 * * *"\n`;
    expect(resolveWorkflowPeriodDays("foo.yml", { readFile })).toBe(1);
  });

  it("returns null when the file cannot be read", () => {
    const readFile = () => {
      throw new Error("ENOENT");
    };
    expect(resolveWorkflowPeriodDays("missing.yml", { readFile })).toBeNull();
  });
});

describe("buildMissedRunTitle / extractWorkflowNameFromMissedRunTitle", () => {
  it("round-trips the workflow name through the deterministic title", () => {
    const title = buildMissedRunTitle("routine-liveness.yml");
    expect(title).toBe("ci-fix: routine-liveness.yml missed its scheduled run");
    expect(extractWorkflowNameFromMissedRunTitle({ title })).toBe("routine-liveness.yml");
  });

  it("returns null for a title that doesn't match the pattern", () => {
    expect(extractWorkflowNameFromMissedRunTitle({ title: "unrelated issue" })).toBeNull();
  });

  it("is never matched by the failing-streak title extractor, and vice versa", () => {
    const missedRunTitle = buildMissedRunTitle("routine-liveness.yml");
    const streakTitle = buildScheduledFailureTitle("routine-liveness.yml", 3);
    expect(extractWorkflowNameFromIssueTitle({ title: missedRunTitle })).toBeNull();
    expect(extractWorkflowNameFromMissedRunTitle({ title: streakTitle })).toBeNull();
  });
});

describe("buildMissedRunBody", () => {
  it("includes the workflow path, last-run time, and period", () => {
    const body = buildMissedRunBody({
      workflowPath: ".github/workflows/routine-liveness.yml",
      lastRunAt: "2026-09-21T15:04:00Z",
      ageHours: 41.9,
      periodDays: 1,
    });
    expect(body).toContain(".github/workflows/routine-liveness.yml");
    expect(body).toContain("2026-09-21T15:04:00Z");
    expect(body).toContain("1-day");
  });

  it("reports 'none found' when there is no last observed run", () => {
    const body = buildMissedRunBody({
      workflowPath: ".github/workflows/new.yml",
      lastRunAt: null,
      ageHours: null,
      periodDays: 1,
    });
    expect(body).toContain("none found");
  });
});

describe("runScheduledWorkflowRecencyCheck", () => {
  const NOW = Date.parse("2026-09-27T08:00:00Z");
  const HOUR_MS = 60 * 60 * 1000;

  it("files one ci-fix issue for an overdue workflow and skips a fresh one", () => {
    const workflows = [
      {
        name: "routine-liveness.yml",
        path: ".github/workflows/routine-liveness.yml",
        file: "routine-liveness.yml",
      },
      { name: "fresh.yml", path: ".github/workflows/fresh.yml", file: "fresh.yml" },
    ];
    const runsByWorkflow = {
      "routine-liveness.yml": [{ createdAt: new Date(NOW - 40 * HOUR_MS).toISOString() }],
      "fresh.yml": [{ createdAt: new Date(NOW - 2 * HOUR_MS).toISOString() }],
    };
    const created = [];

    const results = runScheduledWorkflowRecencyCheck({
      workflows,
      getRuns: (name) => runsByWorkflow[name],
      getPeriodDays: () => 1,
      nowMs: NOW,
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: (title, body) => {
        created.push({ title, body });
        return 55;
      },
    });

    expect(created).toHaveLength(1);
    expect(created[0].title).toBe("ci-fix: routine-liveness.yml missed its scheduled run");
    expect(results).toEqual([
      { workflow: "routine-liveness.yml", status: "overdue", action: "create", issueNumber: 55 },
      { workflow: "fresh.yml", status: "fresh" },
    ]);
  });

  describe("hourly cron", () => {
    const hourly = [
      { name: "release.yml", path: ".github/workflows/release.yml", file: "release.yml" },
    ];
    const run = (ageHours) => {
      const created = [];
      const results = runScheduledWorkflowRecencyCheck({
        workflows: hourly,
        getRuns: () => [{ createdAt: new Date(NOW - ageHours * HOUR_MS).toISOString() }],
        getPeriodDays: () => estimateCronPeriodDays(["17 * * * *"]),
        nowMs: NOW,
        createIssue: (title) => {
          created.push(title);
          return 77;
        },
      });
      return { created, results };
    };

    it("flags an hourly cron whose last scheduled run is stale", () => {
      const { created, results } = run(30);
      expect(created).toEqual(["ci-fix: release.yml missed its scheduled run"]);
      expect(results[0].status).toBe("overdue");
    });

    it("tolerates a delayed run (GitHub starts scheduled runs hours late)", () => {
      const { created, results } = run(8);
      expect(created).toEqual([]);
      expect(results[0].status).toBe("fresh");
    });
  });

  it("does not file for never-ran or undeterminable — same restraint as insufficient-history", () => {
    const workflows = [
      { name: "brand-new.yml", path: ".github/workflows/brand-new.yml", file: "brand-new.yml" },
      { name: "weird-cron.yml", path: ".github/workflows/weird-cron.yml", file: "weird-cron.yml" },
    ];
    let createCalled = false;

    const results = runScheduledWorkflowRecencyCheck({
      workflows,
      getRuns: (name) => (name === "brand-new.yml" ? [] : [{ createdAt: "2026-09-26T00:00:00Z" }]),
      getPeriodDays: (file) => (file === "weird-cron.yml" ? null : 1),
      nowMs: NOW,
      createIssue: () => {
        createCalled = true;
        return 1;
      },
    });

    expect(createCalled).toBe(false);
    expect(results).toEqual([
      { workflow: "brand-new.yml", status: "never-ran" },
      { workflow: "weird-cron.yml", status: "undeterminable" },
    ]);
  });

  // #12328: a cron edit (Sunday -> Saturday 15:23 UTC) leaves the last
  // *schedule*-triggered run stuck at its pre-edit value until the new
  // cron's first occurrence. Without this guard the detector reopens the
  // same ci-fix issue on every run in between, even though the schedule
  // itself hasn't had a chance to fire yet.
  it("does not file or reopen when the workflow file changed too recently for its new schedule to have fired yet", () => {
    const workflows = [
      {
        name: "stale-human-blocked.yml",
        path: ".github/workflows/stale-human-blocked.yml",
        file: "stale-human-blocked.yml",
      },
    ];
    let createCalled = false;
    let reopenCalled = false;

    const results = runScheduledWorkflowRecencyCheck({
      workflows,
      getRuns: () => [{ createdAt: new Date(NOW - 11 * 24 * HOUR_MS).toISOString() }],
      getPeriodDays: () => 7,
      nowMs: NOW,
      getWorkflowModifiedAt: () => new Date(NOW - HOUR_MS).toISOString(),
      searchCiFixIssues: () => [
        { number: 42, title: "ci-fix: stale-human-blocked.yml missed its scheduled run" },
      ],
      getIssueState: () => "open",
      createIssue: () => {
        createCalled = true;
        return 999;
      },
      reopenIssue: () => {
        reopenCalled = true;
      },
    });

    expect(createCalled).toBe(false);
    expect(reopenCalled).toBe(false);
    expect(results).toEqual([{ workflow: "stale-human-blocked.yml", status: "awaiting-rerun" }]);
  });

  it("skips filing a duplicate when an open issue already tracks the missed run", () => {
    const workflows = [
      {
        name: "routine-liveness.yml",
        path: ".github/workflows/routine-liveness.yml",
        file: "routine-liveness.yml",
      },
    ];
    let createCalled = false;

    const results = runScheduledWorkflowRecencyCheck({
      workflows,
      getRuns: () => [{ createdAt: new Date(NOW - 40 * HOUR_MS).toISOString() }],
      getPeriodDays: () => 1,
      nowMs: NOW,
      searchCiFixIssues: () => [
        { number: 9, title: "ci-fix: routine-liveness.yml missed its scheduled run" },
      ],
      getIssueState: () => "open",
      createIssue: () => {
        createCalled = true;
        return 999;
      },
    });

    expect(createCalled).toBe(false);
    expect(results).toEqual([
      { workflow: "routine-liveness.yml", status: "overdue", action: "skip", issueNumber: 9 },
    ]);
  });

  it("reopens a previously-closed missed-run issue instead of creating a duplicate", () => {
    const workflows = [
      {
        name: "routine-liveness.yml",
        path: ".github/workflows/routine-liveness.yml",
        file: "routine-liveness.yml",
      },
    ];
    const reopened = [];

    const results = runScheduledWorkflowRecencyCheck({
      workflows,
      getRuns: () => [{ createdAt: new Date(NOW - 40 * HOUR_MS).toISOString() }],
      getPeriodDays: () => 1,
      nowMs: NOW,
      searchCiFixIssues: () => [
        { number: 12, title: "ci-fix: routine-liveness.yml missed its scheduled run" },
      ],
      getIssueState: () => "closed",
      createIssue: () => 1,
      reopenIssue: (n) => reopened.push(n),
    });

    expect(reopened).toEqual([12]);
    expect(results[0]).toEqual({
      workflow: "routine-liveness.yml",
      status: "overdue",
      action: "reopen",
      issueNumber: 12,
    });
  });

  it("does not conflate a missed-run finding with a failing-streak finding for the same workflow name", () => {
    // A workflow could plausibly be both a failing-streak AND overdue at
    // once. The recency check must produce its own independent status/action
    // and title, never merged with runScheduledWorkflowHealthCheck's output.
    const workflows = [
      { name: "release.yml", path: ".github/workflows/release.yml", file: "release.yml" },
    ];
    const created = [];

    const recencyResults = runScheduledWorkflowRecencyCheck({
      workflows,
      getRuns: () => [{ createdAt: new Date(NOW - 40 * HOUR_MS).toISOString() }],
      getPeriodDays: () => 1,
      nowMs: NOW,
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: (title, body) => {
        created.push({ title, body });
        return 1;
      },
    });

    const streakResults = runScheduledWorkflowHealthCheck({
      workflows,
      threshold: 3,
      getRuns: () => [
        { conclusion: "failure", url: "u1" },
        { conclusion: "failure", url: "u2" },
        { conclusion: "failure", url: "u3" },
      ],
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: () => 2,
    });

    expect(recencyResults[0].status).toBe("overdue");
    expect(streakResults[0].status).toBe("failing-streak");
    expect(created[0].title).not.toBe(
      streakResults[0] && buildScheduledFailureTitle("release.yml", 3)
    );
  });

  // #5815 regression: scheduled-workflow-health.yml's own real 09-22 -> 09-24
  // gap (run_number 38 = 35730550063 at 09-22T12:59Z, run_number 39 =
  // 36005415463 at 09-24T13:24Z, daily cron) must read as overdue at a check
  // point on the missed day, and file exactly one deterministic-title issue.
  it("regression: flags scheduled-workflow-health.yml's own real 09-22 -> 09-24 gap", () => {
    const workflows = [
      {
        name: "scheduled-workflow-health.yml",
        path: ".github/workflows/scheduled-workflow-health.yml",
        file: "scheduled-workflow-health.yml",
      },
    ];
    const created = [];

    const results = runScheduledWorkflowRecencyCheck({
      workflows,
      getRuns: () => [{ createdAt: "2026-09-22T12:59:00Z" }],
      getPeriodDays: () => 1,
      // Real run_number 39 landed at 2026-09-24T13:24Z, ~48h25m after
      // run_number 38 — this check point (48h1m later) sits comfortably past
      // the 36h (24h period + 12h tolerance) overdue budget.
      nowMs: Date.parse("2026-09-24T13:00:00Z"),
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: (title, body) => {
        created.push({ title, body });
        return 77;
      },
    });

    expect(results[0].status).toBe("overdue");
    expect(created).toHaveLength(1);
    expect(created[0].title).toBe("ci-fix: scheduled-workflow-health.yml missed its scheduled run");
  });
});

// #6955: push-triggered advisory workflows on main are in neither the
// scheduled set nor the deploy list, so one can stay red on main with no
// issue filed. This third arm watches an explicit list, on `main` + `push`
// runs only (PR runs fail for PR-specific reasons and must not count).
describe("main-push workflow arm (#6955)", () => {
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "main-push-workflows-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("pins the exact list of watched advisory workflows", () => {
    expect(MAIN_PUSH_WORKFLOW_FILES).toEqual([
      "apps-visual.yml",
      "e2e-screenshots.yml",
      "instruction-regression.yml",
      "post-merge.yml",
      "rialto-visual.yml",
      "rialto-web-e2e.yml",
      "secret-scan.yml",
      "storybook.yml",
    ]);
  });

  it("every listed workflow pushes on main, has no schedule trigger, and is not a deploy workflow (#7601)", () => {
    const workflowsDir = join(import.meta.dirname, "..", "..", ".github", "workflows");
    for (const file of MAIN_PUSH_WORKFLOW_FILES) {
      const on = loadYaml(readFileSync(join(workflowsDir, file), "utf8")).on;
      expect(on.push.branches, file).toContain("main");
      expect(on, file).not.toHaveProperty("schedule");
      expect(DEPLOY_WORKFLOW_FILES, file).not.toContain(file);
    }
  });

  // #7601: the completeness direction. The tests above only assert that every
  // LISTED workflow qualifies; nothing asserted that every QUALIFYING workflow
  // is listed. That is the gap rialto-web-e2e.yml fell through for 5d 8h, and
  // fixing #7601 by appending one file left the next new advisory workflow
  // free to repeat it. A qualifying workflow must be watched or explicitly
  // exempt -- never silently neither.
  it("watches or exempts every push-to-main advisory workflow (#7601)", () => {
    const workflowsDir = join(import.meta.dirname, "..", "..", ".github", "workflows");
    expect(findUnwatchedMainPushWorkflows(workflowsDir)).toEqual([]);
  });

  it("exempts only ci.yml, and states a reason for it", () => {
    expect(Object.keys(MAIN_PUSH_WATCH_EXEMPT_FILES)).toEqual(["ci.yml"]);
    expect(MAIN_PUSH_WATCH_EXEMPT_FILES["ci.yml"]).toMatch(/CI Gate/);
  });

  it("detects a push-to-main trigger in both YAML list forms", () => {
    expect(hasMainPushTrigger("on:\n  push:\n    branches: [main]\n")).toBe(true);
    expect(hasMainPushTrigger("on:\n  push:\n    branches:\n      - main\n")).toBe(true);
    expect(hasMainPushTrigger("on:\n  push:\n    branches: [release]\n")).toBe(false);
    expect(hasMainPushTrigger("on:\n  pull_request:\n    branches: [main]\n")).toBe(false);
    expect(hasMainPushTrigger("on:\n  schedule:\n    - cron: '0 0 * * *'\n")).toBe(false);
  });

  // Fail closed on an unfiltered push: `on: push` with no `branches` fires on
  // EVERY branch, main included, so it must qualify. Reading it as "not a
  // main-push workflow" would reintroduce the silent gap this guard exists to
  // close -- the workflow would be watched by nothing and flagged by nothing.
  it("treats an unfiltered push trigger as pushing to main", () => {
    expect(hasMainPushTrigger("on: push\n")).toBe(true);
    expect(hasMainPushTrigger("on:\n  push:\n")).toBe(true);
    expect(hasMainPushTrigger("on:\n  push:\n    paths:\n      - src/**\n")).toBe(true);
  });

  // YAML allows a bare scalar where a sequence is expected. Pinned so the
  // scalar and sequence forms cannot drift apart.
  it("reads a scalar branch filter the same as a one-item list", () => {
    expect(hasMainPushTrigger("on:\n  push:\n    branches: main\n")).toBe(true);
    expect(hasMainPushTrigger("on:\n  push:\n    branches: release\n")).toBe(false);
    expect(hasMainPushTrigger("on:\n  push:\n    branches-ignore: main\n")).toBe(false);
    expect(hasMainPushTrigger("on:\n  push:\n    branches-ignore: docs\n")).toBe(true);
  });

  // A tag-only push never fires on a branch, so it is not a main-push
  // workflow -- without this, the fail-closed default would report every
  // future tag-triggered workflow as unwatched.
  it("does not treat a tag-only push as pushing to main", () => {
    expect(hasMainPushTrigger("on:\n  push:\n    tags: ['v*']\n")).toBe(false);
    expect(hasMainPushTrigger("on:\n  push:\n    tags: ['v*']\n    branches: [main]\n")).toBe(true);
  });

  it("honours branches-ignore", () => {
    expect(hasMainPushTrigger("on:\n  push:\n    branches-ignore: [main]\n")).toBe(false);
    expect(hasMainPushTrigger("on:\n  push:\n    branches-ignore: [docs]\n")).toBe(true);
  });

  it("reports a qualifying workflow that is listed in none of the sets", () => {
    writeFileSync(join(dir, "stray.yml"), "name: Stray\non:\n  push:\n    branches: [main]\n");
    expect(findUnwatchedMainPushWorkflows(dir)).toEqual([
      { name: "Stray", file: "stray.yml", path: ".github/workflows/stray.yml" },
    ]);
  });

  // The sort is a documented contract ("sorted by file name for deterministic
  // output"), and it takes two entries to exercise the comparator at all --
  // with 0 or 1 result the ordering claim is untested.
  it("returns multiple unwatched workflows sorted by file name", () => {
    writeFileSync(join(dir, "zeta.yml"), "name: Zeta\non:\n  push:\n    branches: [main]\n");
    writeFileSync(join(dir, "alpha.yml"), "name: Alpha\non:\n  push:\n    branches: [main]\n");
    expect(findUnwatchedMainPushWorkflows(dir).map((w) => w.file)).toEqual([
      "alpha.yml",
      "zeta.yml",
    ]);
  });

  it("does not report scheduled, deploy, exempt, or already-listed workflows", () => {
    writeFileSync(
      join(dir, "cron.yml"),
      "name: Cron\non:\n  push:\n    branches: [main]\n  schedule:\n    - cron: '0 0 * * *'\n"
    );
    writeFileSync(join(dir, "ci.yml"), "name: CI\non:\n  push:\n    branches: [main]\n");
    writeFileSync(
      join(dir, "deploy-static.yml"),
      "name: Deploy Static\non:\n  push:\n    branches: [main]\n"
    );
    writeFileSync(
      join(dir, "rialto-visual.yml"),
      "name: Rialto Visual\non:\n  push:\n    branches: [main]\n"
    );
    expect(findUnwatchedMainPushWorkflows(dir)).toEqual([]);
  });

  it("every listed file exists in the real repo", () => {
    const real = findMainPushWorkflows(
      join(import.meta.dirname, "..", "..", ".github", "workflows")
    );
    expect(real.map((w) => w.file)).toEqual([...MAIN_PUSH_WORKFLOW_FILES].sort());
  });

  it("skips a listed file that does not exist on disk and reads the workflow name", () => {
    writeFileSync(join(dir, "e2e-screenshots.yml"), "name: E2E Screenshots\non:\n  push:\n");
    expect(findMainPushWorkflows(dir)).toEqual([
      {
        name: "E2E Screenshots",
        file: "e2e-screenshots.yml",
        path: ".github/workflows/e2e-screenshots.yml",
      },
    ]);
  });

  it("queries runs on branch main and event push only", () => {
    const args = mainPushRunArgs("E2E Screenshots", 3);
    expect(args).toEqual(
      expect.arrayContaining([
        "--workflow",
        "E2E Screenshots",
        "--branch",
        "main",
        "--event",
        "push",
      ])
    );
    expect(args[args.indexOf("--limit") + 1]).toBe("50");
  });

  it("yields failing-streak for a 3-run red streak, titled without 'scheduled'", () => {
    const created = [];
    const results = runScheduledWorkflowHealthCheck({
      workflows: [
        {
          name: "E2E Screenshots",
          path: ".github/workflows/e2e-screenshots.yml",
          kind: "main-push",
        },
      ],
      threshold: 3,
      getRuns: () => [
        { conclusion: "failure", url: "u1" },
        { conclusion: "failure", url: "u2" },
        { conclusion: "failure", url: "u3" },
      ],
      createIssue: (title, body) => {
        created.push({ title, body });
        return 7;
      },
    });
    expect(results[0].status).toBe("failing-streak");
    expect(created[0].title).toBe("ci-fix: E2E Screenshots has failed 3 consecutive runs");
    expect(created[0].body).toContain("`main`");
    expect(created[0].body).not.toContain("scheduled");
  });

  it("dedupes: an existing open issue for the workflow is not refiled", () => {
    let createCalled = false;
    const results = runScheduledWorkflowHealthCheck({
      workflows: [
        {
          name: "E2E Screenshots",
          path: ".github/workflows/e2e-screenshots.yml",
          kind: "main-push",
        },
      ],
      threshold: 3,
      getRuns: () => Array.from({ length: 3 }, (_, i) => ({ conclusion: "failure", url: `u${i}` })),
      searchCiFixIssues: () => [
        { number: 9, title: "ci-fix: E2E Screenshots has failed 3 consecutive runs" },
      ],
      getIssueState: () => "open",
      createIssue: () => {
        createCalled = true;
        return 1;
      },
    });
    expect(createCalled).toBe(false);
    expect(results[0].action).toBe("skip");
  });

  it("a red PR-only history yields nothing because the arm never fetches PR runs", () => {
    // The fetch is already filtered to main+push (asserted above), so a
    // history containing only green push runs is healthy.
    const results = runScheduledWorkflowHealthCheck({
      workflows: [
        {
          name: "E2E Screenshots",
          path: ".github/workflows/e2e-screenshots.yml",
          kind: "main-push",
        },
      ],
      threshold: 3,
      getRuns: () => [{ conclusion: "success", url: "u1" }],
      createIssue: () => {
        throw new Error("must not file");
      },
    });
    expect(results[0].status).not.toBe("failing-streak");
  });

  it("reports a streak when cancelled runs crowd the newest 8 push runs (#10220)", () => {
    // A shared concurrency group cancels pending runs in a merge burst. Every
    // run that actually executed is red; the stub honours the arm's own
    // `--limit`, as `gh run list` does.
    const history = [
      { conclusion: "", url: "in-progress" },
      { conclusion: "cancelled", url: "c1" },
      { conclusion: "cancelled", url: "c2" },
      { conclusion: "cancelled", url: "c3" },
      { conclusion: "failure", url: "f1" },
      { conclusion: "cancelled", url: "c4" },
      { conclusion: "cancelled", url: "c5" },
      { conclusion: "failure", url: "f2" },
      ...Array.from({ length: 10 }, (_, i) => ({ conclusion: "failure", url: `f${i + 3}` })),
    ];
    const created = [];
    const results = runScheduledWorkflowHealthCheck({
      workflows: [
        {
          name: "E2E Screenshots",
          path: ".github/workflows/e2e-screenshots.yml",
          kind: "main-push",
        },
      ],
      threshold: 3,
      getRuns: (name) => {
        const args = mainPushRunArgs(name, 3);
        return history.slice(0, Number(args[args.indexOf("--limit") + 1]));
      },
      createIssue: (title, body) => {
        created.push({ title, body });
        return 7;
      },
    });
    expect(results[0].status).toBe("failing-streak");
    expect(created[0].body).toContain("f1");
    expect(created[0].body).toContain("f3");
  });
});

// #8066: classifyScheduledWorkflowHealth only ever looks at the `threshold`
// most recent runs, so a workflow that flaps (red, red, green, red, red,
// red, green, ...) almost never presents a uniform window at the exact
// moment the daily detector samples, and reads as "healthy" no matter how
// red it actually is. apps-visual.yml sat 56% red on `main` for a week with
// zero issues filed because of exactly this blind spot. This axis asks a
// structurally different question — "what fraction of a wide sample
// failed?" — independent of whether the most recent runs form a streak.
describe("classifyFailureRate", () => {
  it("flags a flapping workflow that never streaks 3-in-a-row at the head but fails most of the time", () => {
    // red, red, green, red, red, red, green — the exact flap pattern quoted
    // in #8066. classifyScheduledWorkflowHealth's 3-run head window
    // ([failure, failure, success]) is never uniform, so it reports
    // healthy no matter how red the workflow actually is.
    const runs = [
      { conclusion: "failure", url: "u1" },
      { conclusion: "failure", url: "u2" },
      { conclusion: "success", url: "u3" },
      { conclusion: "failure", url: "u4" },
      { conclusion: "failure", url: "u5" },
      { conclusion: "failure", url: "u6" },
      { conclusion: "success", url: "u7" },
    ];

    expect(classifyScheduledWorkflowHealth({ runs, threshold: 3 }).status).toBe("healthy");

    const rate = classifyFailureRate({ runs, minSample: 7, ratePct: 40 });
    expect(rate.status).toBe("flapping");
    expect(rate.sample).toBe(7);
    expect(rate.failureCount).toBe(5);
  });

  it("reports healthy when the failure rate is below the threshold", () => {
    const runs = Array.from({ length: 10 }, (_, i) => ({
      conclusion: i < 2 ? "failure" : "success",
    }));
    const rate = classifyFailureRate({ runs, minSample: 10, ratePct: 40 });
    expect(rate.status).toBe("healthy");
    expect(rate.failureRatePct).toBe(20);
  });

  it("excludes skipped and cancelled runs from the rate denominator (#4538/#4685)", () => {
    const runs = [
      { conclusion: "failure" },
      { conclusion: "failure" },
      { conclusion: "skipped" },
      { conclusion: "cancelled" },
      { conclusion: "success" },
      { conclusion: "failure" },
    ];
    // Usable: failure, failure, success, failure -> 3/4 = 75%.
    const rate = classifyFailureRate({ runs, minSample: 4, ratePct: 50 });
    expect(rate.sample).toBe(4);
    expect(rate.failureCount).toBe(3);
    expect(rate.status).toBe("flapping");
  });

  it("returns insufficient-sample, never healthy, when usable runs are below the minimum", () => {
    const runs = [{ conclusion: "failure" }, { conclusion: "success" }];
    const rate = classifyFailureRate({ runs, minSample: 10, ratePct: 40 });
    expect(rate.status).toBe("insufficient-sample");
    expect(rate.status).not.toBe("healthy");
  });

  it("fails closed to insufficient-sample on an empty run list", () => {
    expect(classifyFailureRate({ runs: [], minSample: 5, ratePct: 40 }).status).toBe(
      "insufficient-sample"
    );
  });

  it("fails closed to insufficient-sample on an undefined runs argument", () => {
    expect(classifyFailureRate({ runs: undefined, minSample: 5, ratePct: 40 }).status).toBe(
      "insufficient-sample"
    );
  });

  it("excludes runs with a missing conclusion from the usable sample rather than guessing", () => {
    const runs = [
      { conclusion: "failure" },
      { conclusion: "failure" },
      { conclusion: undefined },
      {},
    ];
    // Only 2 usable runs once the missing-conclusion ones are excluded —
    // below the minSample of 3, so this must not guess a rate from them.
    const rate = classifyFailureRate({ runs, minSample: 3, ratePct: 40 });
    expect(rate.status).toBe("insufficient-sample");
    expect(rate.sample).toBe(2);
  });

  it("falls back to the default minSample/ratePct when given invalid values", () => {
    expect(DEFAULT_FLAPPING_MIN_SAMPLE).toBeGreaterThan(0);
    expect(DEFAULT_FLAPPING_RATE_PCT).toBeGreaterThan(0);
    const runs = Array.from({ length: DEFAULT_FLAPPING_MIN_SAMPLE }, () => ({
      conclusion: "failure",
    }));
    const rate = classifyFailureRate({ runs, minSample: Number.NaN, ratePct: -1 });
    expect(rate.status).toBe("flapping");
  });
});

// #8066's own doc comment calls this axis "the structural sibling of #5815
// (recency)" -- but only the streak (#4287/#4290) and recency (#12328) axes
// ever got the workflowModifiedAt guard. A workflow fixed by editing its
// file still shows its pre-fix failures in the newest-minSample window until
// minSample fresh runs accumulate, so the rate axis could file a brand-new
// `ci-fix: ... is flapping` issue the run right after the fix landed.
describe("classifyFailureRate — workflowModifiedAt (fix-vs-failure ordering, #8066)", () => {
  const runsOf = (conclusion, length) => Array.from({ length }, () => ({ conclusion }));

  it("reports awaiting-rerun, not flapping, when every failure in the newest window predates the fix", () => {
    const stale = runsOf("failure", DEFAULT_FLAPPING_MIN_SAMPLE).map((run, i) => ({
      ...run,
      createdAt: new Date(Date.UTC(2026, 7, 1 + i)).toISOString(),
    }));
    const rate = classifyFailureRate({
      runs: stale,
      workflowModifiedAt: "2026-08-25T00:00:00Z",
    });
    expect(rate.status).toBe("awaiting-rerun");
  });

  it("still reports flapping when a failure in the newest window postdates the fix", () => {
    const runs = [
      { conclusion: "failure", createdAt: "2026-08-26T00:00:00Z" },
      ...runsOf("failure", DEFAULT_FLAPPING_MIN_SAMPLE - 1).map((run, i) => ({
        ...run,
        createdAt: new Date(Date.UTC(2026, 7, 1 + i)).toISOString(),
      })),
    ];
    const rate = classifyFailureRate({ runs, workflowModifiedAt: "2026-08-25T00:00:00Z" });
    expect(rate.status).toBe("flapping");
  });

  it("keeps the default flapping behavior when workflowModifiedAt is absent", () => {
    const rate = classifyFailureRate({ runs: runsOf("failure", DEFAULT_FLAPPING_MIN_SAMPLE) });
    expect(rate.status).toBe("flapping");
  });
});

// #11109: the sample is the last N runs however old they are, so a workflow
// that was red for days and then fixed stays above the rate for as long as the
// red block is in the window, and the daily check reopens the closed issue.
describe("classifyFailureRate — recovered workflow (#11109)", () => {
  const runsOf = (conclusion, length) => Array.from({ length }, () => ({ conclusion }));
  // e2e-screenshots.yml at the 2026-12-07T21:35Z reopen, newest first: 15
  // green, one red, 8 green, then the old red block.
  const E2E_SCREENSHOTS_AT_REOPEN = [
    ...runsOf("success", 15),
    ...runsOf("failure", 1),
    ...runsOf("success", 8),
    ...runsOf("failure", 52),
  ];

  it("reports recovered when the newest runs are below the rate the full window is above", () => {
    const rate = classifyFailureRate({ runs: E2E_SCREENSHOTS_AT_REOPEN });
    expect(rate.status).toBe("recovered");
    expect(rate.sample).toBe(76);
    expect(rate.failureCount).toBe(53);
  });

  it("stays flapping when the newest runs are still at the rate", () => {
    const failuresInNewest = (DEFAULT_FLAPPING_MIN_SAMPLE * DEFAULT_FLAPPING_RATE_PCT) / 100;
    const runs = [
      ...runsOf("success", DEFAULT_FLAPPING_MIN_SAMPLE - failuresInNewest),
      ...runsOf("failure", failuresInNewest),
      ...runsOf("failure", 40),
    ];
    expect(classifyFailureRate({ runs }).status).toBe("flapping");
  });

  it("reports recovered at 7 failures in the newest 20, one below the flapping boundary", () => {
    const runs = [...runsOf("success", 13), ...runsOf("failure", 7), ...runsOf("failure", 40)];
    const rate = classifyFailureRate({ runs });
    expect(rate.failureCount / rate.sample).toBeGreaterThanOrEqual(0.4);
    expect(rate.status).toBe("recovered");
  });

  it("does not let cancelled, skipped or unfinished runs count as newer evidence", () => {
    const runs = [
      ...runsOf("cancelled", 10),
      ...runsOf("skipped", 10),
      ...runsOf(null, 5),
      ...runsOf("failure", DEFAULT_FLAPPING_MIN_SAMPLE),
    ];
    expect(classifyFailureRate({ runs }).status).toBe("flapping");
  });

  it("neither files nor reopens an issue for a recovered workflow, and says why", () => {
    const writes = [];
    const logs = [];

    const results = runWorkflowFailureRateCheck({
      workflows: [{ name: "E2E Screenshots", path: ".github/workflows/e2e-screenshots.yml" }],
      getRuns: () => E2E_SCREENSHOTS_AT_REOPEN,
      searchCiFixIssues: () => [
        { number: 11109, title: "ci-fix: E2E Screenshots is flapping at 80.3% failures" },
      ],
      getIssueState: () => "closed",
      createIssue: () => writes.push("create"),
      reopenIssue: () => writes.push("reopen"),
      log: (msg) => logs.push(msg),
    });

    expect(writes).toEqual([]);
    expect(results).toEqual([{ workflow: "E2E Screenshots", status: "recovered" }]);
    expect(logs).toEqual([expect.stringContaining("E2E Screenshots")]);
  });
});

// Real measured history (#8066): apps-visual.yml on `main`, 2026-10-25 ->
// 2026-11-01 — 87 of 156 runs red (56%), evenly interleaved via a
// Bresenham-style distribution so no 3-run streak ever sits at the head
// (the first entry here is a success), the exact shape that let this
// workflow survive a week of red with zero issues filed.
describe("classifyFailureRate — apps-visual.yml real history (#8066)", () => {
  const TOTAL = 156;
  const FAILURES = 87;
  let acc = 0;
  const APPS_VISUAL_REAL_HISTORY = Array.from({ length: TOTAL }, () => {
    acc += FAILURES;
    const isFailure = acc >= TOTAL;
    if (isFailure) acc -= TOTAL;
    return { conclusion: isFailure ? "failure" : "success" };
  });

  it("is built from the measured 87/156 ratio and never streaks 3 failures at the head", () => {
    expect(APPS_VISUAL_REAL_HISTORY.filter((r) => r.conclusion === "failure")).toHaveLength(
      FAILURES
    );
    expect(
      classifyScheduledWorkflowHealth({ runs: APPS_VISUAL_REAL_HISTORY, threshold: 3 }).status
    ).toBe("healthy");
  });

  it("is flagged flapping by classifyFailureRate even though the streak detector calls it healthy", () => {
    const rate = classifyFailureRate({
      runs: APPS_VISUAL_REAL_HISTORY,
      minSample: 20,
      ratePct: 40,
    });
    expect(rate.status).toBe("flapping");
    expect(rate.failureRatePct).toBeCloseTo((FAILURES / TOTAL) * 100, 1);
  });
});

describe("buildFlappingFailureTitle / extractWorkflowNameFromFlappingTitle", () => {
  it("round-trips the workflow name through the deterministic title", () => {
    const title = buildFlappingFailureTitle("apps-visual.yml", 55.8);
    expect(title).toBe("ci-fix: apps-visual.yml is flapping at 55.8% failures");
    expect(extractWorkflowNameFromFlappingTitle({ title })).toBe("apps-visual.yml");
  });

  it("returns null for a title that doesn't match the pattern", () => {
    expect(extractWorkflowNameFromFlappingTitle({ title: "unrelated issue" })).toBeNull();
  });

  // The finding title must be honest — a flapping workflow has not "failed N
  // consecutive runs" — and a streak-filed issue must never be confused with
  // a rate-filed one, in either direction.
  it("is never matched by the streak or missed-run title extractors, and vice versa", () => {
    const flappingTitle = buildFlappingFailureTitle("apps-visual.yml", 55.8);
    const streakTitle = buildScheduledFailureTitle("apps-visual.yml", 3);
    const missedRunTitle = buildMissedRunTitle("apps-visual.yml");

    expect(extractWorkflowNameFromIssueTitle({ title: flappingTitle })).toBeNull();
    expect(extractWorkflowNameFromMissedRunTitle({ title: flappingTitle })).toBeNull();
    expect(extractWorkflowNameFromFlappingTitle({ title: streakTitle })).toBeNull();
    expect(extractWorkflowNameFromFlappingTitle({ title: missedRunTitle })).toBeNull();
  });
});

describe("buildFlappingFailureBody", () => {
  it("includes the workflow path, failure rate, and sample size", () => {
    const body = buildFlappingFailureBody({
      workflowPath: ".github/workflows/apps-visual.yml",
      failureRatePct: 55.8,
      sample: 156,
      failureCount: 87,
    });
    expect(body).toContain(".github/workflows/apps-visual.yml");
    expect(body).toContain("55.8%");
    expect(body).toContain("87");
    expect(body).toContain("156");
  });
});

describe("mainPushRateRunArgs", () => {
  it("queries a wider window than the streak arm for the same workflow", () => {
    const streakArgs = mainPushRunArgs("apps-visual.yml", 3);
    const rateArgs = mainPushRateRunArgs("apps-visual.yml", DEFAULT_FLAPPING_MIN_SAMPLE);
    const streakLimit = Number(streakArgs[streakArgs.indexOf("--limit") + 1]);
    const rateLimit = Number(rateArgs[rateArgs.indexOf("--limit") + 1]);
    expect(rateLimit).toBeGreaterThan(streakLimit);
    expect(rateArgs).toEqual(
      expect.arrayContaining([
        "--branch",
        "main",
        "--event",
        "push",
        "--workflow",
        "apps-visual.yml",
      ])
    );
  });
});

describe("runWorkflowFailureRateCheck", () => {
  const FLAPPING_RUNS = [
    { conclusion: "failure" },
    { conclusion: "failure" },
    { conclusion: "success" },
    { conclusion: "failure" },
    { conclusion: "failure" },
    { conclusion: "failure" },
    { conclusion: "success" },
  ];

  it("files one ci-fix issue for a flapping workflow and skips a healthy one", () => {
    const workflows = [
      { name: "apps-visual.yml", path: ".github/workflows/apps-visual.yml" },
      { name: "healthy.yml", path: ".github/workflows/healthy.yml" },
    ];
    const runsByWorkflow = {
      "apps-visual.yml": FLAPPING_RUNS,
      "healthy.yml": Array.from({ length: 7 }, () => ({ conclusion: "success" })),
    };
    const created = [];

    const results = runWorkflowFailureRateCheck({
      workflows,
      minSample: 7,
      ratePct: 40,
      getRuns: (name) => runsByWorkflow[name],
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: (title, body, labels) => {
        created.push({ title, body, labels });
        return 321;
      },
    });

    expect(created).toHaveLength(1);
    expect(created[0].title).toBe("ci-fix: apps-visual.yml is flapping at 71.4% failures");
    expect(created[0].labels).toEqual(["ci-fix", COORDINATION_LABELS.READY]);
    expect(results).toEqual([
      { workflow: "apps-visual.yml", status: "flapping", action: "create", issueNumber: 321 },
      { workflow: "healthy.yml", status: "healthy" },
    ]);
  });

  it("skips filing a duplicate when an open issue already tracks the flapping rate", () => {
    const workflows = [{ name: "apps-visual.yml", path: ".github/workflows/apps-visual.yml" }];
    let createCalled = false;

    const results = runWorkflowFailureRateCheck({
      workflows,
      minSample: 7,
      ratePct: 40,
      getRuns: () => FLAPPING_RUNS,
      searchCiFixIssues: () => [
        { number: 11, title: "ci-fix: apps-visual.yml is flapping at 71.4% failures" },
      ],
      getIssueState: () => "open",
      createIssue: () => {
        createCalled = true;
        return 999;
      },
    });

    expect(createCalled).toBe(false);
    expect(results).toEqual([
      { workflow: "apps-visual.yml", status: "flapping", action: "skip", issueNumber: 11 },
    ]);
  });

  it("does not report insufficient-sample as flapping and never creates an issue for it", () => {
    const workflows = [{ name: "new.yml", path: ".github/workflows/new.yml" }];
    let createCalled = false;

    const results = runWorkflowFailureRateCheck({
      workflows,
      minSample: 20,
      ratePct: 40,
      getRuns: () => [{ conclusion: "failure" }],
      createIssue: () => {
        createCalled = true;
        return 1;
      },
    });

    expect(createCalled).toBe(false);
    expect(results).toEqual([{ workflow: "new.yml", status: "insufficient-sample" }]);
  });

  it("files no issue, and logs why, for a flapping rate whose failures all predate the workflow's last change", () => {
    const workflow = { name: "chaos-agent.yml", path: ".github/workflows/chaos-agent.yml" };
    const stale = Array.from({ length: DEFAULT_FLAPPING_MIN_SAMPLE }, (_, i) => ({
      conclusion: "failure",
      createdAt: new Date(Date.UTC(2026, 7, 1 + i)).toISOString(),
    }));
    const logs = [];
    let createCalled = false;

    const results = runWorkflowFailureRateCheck({
      workflows: [workflow],
      getRuns: () => stale,
      getWorkflowModifiedAt: () => "2026-08-25T00:00:00Z",
      createIssue: () => {
        createCalled = true;
        return 1;
      },
      log: (msg) => logs.push(msg),
    });

    expect(createCalled).toBe(false);
    expect(results).toEqual([{ workflow: "chaos-agent.yml", status: "awaiting-rerun" }]);
    expect(logs.some((m) => m.includes("awaiting"))).toBe(true);
  });
});

describe("cancelled-as-failure workflows (#8376)", () => {
  const cancelledRuns = [
    { conclusion: "cancelled", url: "u1" },
    { conclusion: "cancelled", url: "u2" },
    { conclusion: "cancelled", url: "u3" },
  ];

  it("by default still excludes cancelled runs from the streak", () => {
    expect(classifyScheduledWorkflowHealth({ runs: cancelledRuns, threshold: 3 }).status).toBe(
      "insufficient-history"
    );
  });

  it("counts cancelled runs as failures when cancelledCountsAsFailure is set", () => {
    const health = classifyScheduledWorkflowHealth({
      runs: cancelledRuns,
      threshold: 3,
      cancelledCountsAsFailure: true,
    });
    expect(health.status).toBe("failing-streak");
    expect(health.streak).toBe(3);
  });

  it("still excludes skipped runs when cancelledCountsAsFailure is set", () => {
    const runs = [{ conclusion: "skipped" }, ...cancelledRuns];
    const health = classifyScheduledWorkflowHealth({
      runs,
      threshold: 3,
      cancelledCountsAsFailure: true,
    });
    expect(health.status).toBe("failing-streak");
    expect(health.failingRuns).toHaveLength(3);
  });

  it("lists nightly-compliance.yml and the real workflow is scheduled", () => {
    expect(CANCELLED_IS_FAILURE_WORKFLOW_FILES).toContain("nightly-compliance.yml");
    const scheduled = findScheduledWorkflows(
      join(import.meta.dirname, "..", "..", ".github", "workflows")
    );
    const entry = scheduled.find((w) => w.file === "nightly-compliance.yml");
    expect(entry).toBeDefined();
  });

  it("files a ci-fix issue for a listed workflow whose runs all timed out", () => {
    const created = [];
    const results = runScheduledWorkflowHealthCheck({
      workflows: [
        { name: "nightly-compliance", path: ".github/workflows/nightly-compliance.yml" },
        { name: "other", path: ".github/workflows/other.yml" },
      ],
      threshold: 3,
      getRuns: () => cancelledRuns,
      createIssue: (title) => {
        created.push(title);
        return 7;
      },
    });
    expect(created).toEqual(["ci-fix: nightly-compliance has failed 3 consecutive scheduled runs"]);
    expect(results[0].status).toBe("failing-streak");
    expect(results[1].status).toBe("insufficient-history");
  });
});

describe("estimateFailureCadenceDays", () => {
  it("reuses the daily and weekly estimates and adds a monthly one", () => {
    expect(estimateFailureCadenceDays(["0 6 * * *"])).toBe(1);
    expect(estimateFailureCadenceDays(["0 6 * * 1"])).toBe(7);
    expect(estimateFailureCadenceDays(["0 6 1 * *"])).toBe(31);
  });

  it("returns null for shapes it cannot classify", () => {
    expect(estimateFailureCadenceDays(["*/15 * * * *"])).toBeNull();
    expect(estimateFailureCadenceDays(["0 6 1 3 *"])).toBeNull();
    expect(estimateFailureCadenceDays([])).toBeNull();
  });
});

describe("cadenceFailureThreshold", () => {
  it("flags a monthly workflow after one failure and a weekly one after two", () => {
    expect(cadenceFailureThreshold(31, 3)).toBe(1);
    expect(cadenceFailureThreshold(7, 3)).toBe(2);
  });

  it("keeps the base threshold for daily, unknown or invalid cadence", () => {
    expect(cadenceFailureThreshold(1, 3)).toBe(3);
    expect(cadenceFailureThreshold(null, 3)).toBe(3);
    expect(cadenceFailureThreshold(Number.NaN, 3)).toBe(3);
  });

  it("never raises an explicitly lower base threshold", () => {
    expect(cadenceFailureThreshold(7, 1)).toBe(1);
  });
});

describe("runScheduledWorkflowHealthCheck cadence scaling", () => {
  const failing = (n) =>
    Array.from({ length: n }, (_, i) => ({ conclusion: "failure", url: `u${i}` }));
  const run = (periodDays, runCount) => {
    const created = [];
    const results = runScheduledWorkflowHealthCheck({
      workflows: [{ name: "w.yml", file: "w.yml", path: ".github/workflows/w.yml" }],
      getRuns: () => failing(runCount),
      getPeriodDays: () => periodDays,
      createIssue: (title) => {
        created.push(title);
        return 7;
      },
    });
    return { created, results };
  };

  it("flags a monthly workflow with a single failure", () => {
    const { created, results } = run(31, 1);
    expect(results[0].status).toBe("failing-streak");
    expect(created).toEqual(["ci-fix: w.yml has failed 1 consecutive scheduled runs"]);
  });

  it("does not flag a daily workflow with a single failure", () => {
    expect(run(1, 1).results[0].status).toBe("insufficient-history");
  });

  it("falls back to the default threshold when cadence is unknown", () => {
    expect(run(null, 2).results[0].status).toBe("insufficient-history");
    expect(run(null, 3).results[0].status).toBe("failing-streak");
  });

  it("does not scale deploy workflows", () => {
    const results = runScheduledWorkflowHealthCheck({
      workflows: [{ name: "d.yml", path: "p", kind: "deploy" }],
      getRuns: () => failing(1),
      getPeriodDays: () => 31,
      createIssue: () => 1,
    });
    expect(results[0].status).toBe("insufficient-history");
  });
});

// Mechanism (fix-protocol.md §4b): closes the class behind the
// classifyFailureRate fix above. Two of these three axes already needed
// their own dedicated fix (and issue) to gain the workflowModifiedAt guard
// after shipping without it (#4287/#4290 streak, #12328 recency) before this
// PR closed the third (#8066 rate). A fourth axis -- or an edit to these
// three -- that drops the parameter would reach main with no automated
// signal; this fails loudly on that instead. Exempt an axis here only with a
// written reason, never silently.
describe("every classify* axis function carries the workflowModifiedAt freshness guard", () => {
  const WORKFLOW_MODIFIED_AT_EXEMPT = {};

  const axisClassifiers = {
    classifyScheduledWorkflowHealth,
    classifyRunRecency,
    classifyFailureRate,
  };

  for (const [name, fn] of Object.entries(axisClassifiers)) {
    if (name in WORKFLOW_MODIFIED_AT_EXEMPT) continue;
    it(`${name} accepts a workflowModifiedAt parameter`, () => {
      expect(fn.toString()).toContain("workflowModifiedAt");
    });
  }

  it("never exempts an axis without a written reason", () => {
    for (const reason of Object.values(WORKFLOW_MODIFIED_AT_EXEMPT)) {
      expect(typeof reason).toBe("string");
      expect(reason.length).toBeGreaterThan(0);
    }
  });
});

// #10999: codeql.yml and GitHub's dynamic code-scanning workflow are both
// named CodeQL, so a lookup by name makes gh fail and aborts the whole run.
describe("run lookup with a shared workflow name", () => {
  const workflows = [{ name: "CodeQL", file: "codeql.yml", path: ".github/workflows/codeql.yml" }];
  const getRuns = (ref) => {
    if (ref === "CodeQL") {
      throw new Error("could not resolve to a unique workflow; found: codeql.yml codeql");
    }
    return [];
  };

  it.each([
    ["health", runScheduledWorkflowHealthCheck],
    ["recency", runScheduledWorkflowRecencyCheck],
    ["failure-rate", runWorkflowFailureRateCheck],
  ])("looks runs up by file name in the %s check", (_label, check) => {
    const results = check({ workflows, getRuns, getPeriodDays: () => 1, createIssue: () => 1 });

    expect(results[0].workflow).toBe("CodeQL");
  });
});
