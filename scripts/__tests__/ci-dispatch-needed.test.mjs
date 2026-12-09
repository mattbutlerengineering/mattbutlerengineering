import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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

/**
 * The predicate above is only half the guarantee: the workflows read the CLI's
 * EXIT CODE, and only an exact 1 suppresses the dispatch. These pin each code
 * at the process level, because a future edit that flips them — or drops the
 * empty-SHA guard — would leave an automation PR with no `CI Gate` while every
 * predicate test above still passed.
 */
describe("ci-dispatch-needed CLI exit codes", () => {
  const script = fileURLToPath(new URL("../ci-dispatch-needed.mjs", import.meta.url));

  /** Runs the CLI with a stub `gh` first on PATH. Returns its exit code. */
  function runCli(ghScript, args) {
    const dir = mkdtempSync(join(tmpdir(), "ci-dispatch-needed-"));
    try {
      const stub = join(dir, "gh");
      writeFileSync(stub, ghScript, { mode: 0o755 });
      const result = spawnSync(process.execPath, [script, ...args], {
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
        encoding: "utf-8",
      });
      return result.status;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const COVERED = `#!/bin/sh
case "$2" in
  *"/jobs"*) echo '{"total_count": 9}' ;;
  *) echo '{"workflow_runs": [{"id": 1, "event": "pull_request", "conclusion": "success"}]}' ;;
esac
`;
  const ZERO_JOB = `#!/bin/sh
case "$2" in
  *"/jobs"*) echo '{"total_count": 0}' ;;
  *) echo '{"workflow_runs": [{"id": 1, "event": "pull_request", "conclusion": "failure"}]}' ;;
esac
`;
  const BROKEN = `#!/bin/sh
echo "gh: boom" >&2
exit 1
`;

  const fast = ["--repo", "o/r", "--timeout-seconds", "1", "--interval-seconds", "1"];

  it("exits 1 — and only 1 — when a gate-reporting pull_request run covers the SHA", () => {
    expect(runCli(COVERED, [...fast, "--sha", "abc123"])).toBe(1);
  });

  it("exits 0 when the only pull_request run ran zero jobs", () => {
    expect(runCli(ZERO_JOB, [...fast, "--sha", "abc123"])).toBe(0);
  });

  it("exits 0 when the gh call fails, so a broken guard still dispatches", () => {
    expect(runCli(BROKEN, [...fast, "--sha", "abc123"])).toBe(0);
  });

  it("exits 0 when no --sha is given, rather than suppressing on a missing input", () => {
    expect(runCli(COVERED, ["--repo", "o/r"])).toBe(0);
  });

  it("terminates rather than hanging when nothing ever covers the SHA", () => {
    expect(runCli(`#!/bin/sh\necho '{"workflow_runs": []}'\n`, [...fast, "--sha", "abc123"])).toBe(
      0
    );
  });
});
