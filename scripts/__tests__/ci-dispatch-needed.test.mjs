import { describe, expect, it } from "vitest";

import { needsCiDispatch } from "../ci-dispatch-needed.mjs";

/**
 * #10009: an automation PR opened with AUTOMATION_PAT fires its own
 * `pull_request` CI run, so the unconditional `gh workflow run ci.yml` step
 * every PR-opening workflow carries (required by check-ci-dispatch.mjs) starts
 * a SECOND full ci.yml run on the same SHA. Measured 2026-12-09: 36 of the 42
 * dispatched ci.yml runs in 3.32 d had a `pull_request` sibling on the same
 * SHA, billing 752 runner minutes.
 *
 * The decision must fail SAFE: when nothing proves a `pull_request` run will
 * report, dispatch. A missing CI Gate leaves the PR permanently BLOCKED
 * (#3538), which is far worse than a duplicate run.
 */
describe("needsCiDispatch", () => {
  it("needs a dispatch when the SHA has no ci.yml run at all", () => {
    expect(needsCiDispatch([])).toBe(true);
  });

  it("needs a dispatch when the only runs came from a dispatch", () => {
    expect(needsCiDispatch([{ event: "workflow_dispatch", conclusion: null }])).toBe(true);
  });

  it("does NOT need a dispatch when a pull_request run is running jobs", () => {
    expect(needsCiDispatch([{ event: "pull_request", conclusion: null, jobCount: 9 }])).toBe(false);
  });

  it("does NOT need a dispatch when a pull_request run already passed", () => {
    expect(needsCiDispatch([{ event: "pull_request", conclusion: "success", jobCount: 9 }])).toBe(
      false
    );
  });

  it("counts a FAILING pull_request run as covering: its jobs reported a CI Gate", () => {
    expect(needsCiDispatch([{ event: "pull_request", conclusion: "failure", jobCount: 9 }])).toBe(
      false
    );
  });

  /**
   * The decisive case. Almost every push to `changeset-release/main` spawns
   * bot-origin `pull_request` runs that conclude `failure` with ZERO jobs
   * (.claude/rules/gotchas-ci-merge.md): 7 of 7 measured 2026-12-09. No job
   * ran, so no `CI Gate` reported, so such a run covers nothing — reading it
   * as cover would leave the Version Packages PR permanently BLOCKED.
   */
  it("ignores a ZERO-JOB pull_request run: no job means no CI Gate", () => {
    expect(needsCiDispatch([{ event: "pull_request", conclusion: "failure", jobCount: 0 }])).toBe(
      true
    );
  });

  it("ignores a CANCELLED pull_request run, which reports no CI Gate", () => {
    expect(needsCiDispatch([{ event: "pull_request", conclusion: "cancelled", jobCount: 9 }])).toBe(
      true
    );
  });

  it("ignores a push run: a push to a branch is not the PR's CI Gate", () => {
    expect(needsCiDispatch([{ event: "push", conclusion: "success", jobCount: 9 }])).toBe(true);
  });

  it("takes the live pull_request run even when a cancelled one precedes it", () => {
    expect(
      needsCiDispatch([
        { event: "pull_request", conclusion: "cancelled", jobCount: 9 },
        { event: "pull_request", conclusion: null, jobCount: 3 },
      ])
    ).toBe(false);
  });

  it("needs a dispatch when a pull_request run's job count is unknown", () => {
    expect(needsCiDispatch([{ event: "pull_request", conclusion: null }])).toBe(true);
  });

  it("fails safe on a non-array: dispatch rather than risk no CI Gate", () => {
    expect(needsCiDispatch(undefined)).toBe(true);
    expect(needsCiDispatch(null)).toBe(true);
  });
});
