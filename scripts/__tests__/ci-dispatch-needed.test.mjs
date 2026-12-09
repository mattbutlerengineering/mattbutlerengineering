import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

import { COVERED_EXIT_CODE, needsCiDispatch } from "../ci-dispatch-needed.mjs";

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

const script = fileURLToPath(new URL("../ci-dispatch-needed.mjs", import.meta.url));

/**
 * The predicate above is only half the guarantee: the workflows read the CLI's
 * EXIT CODE, and only COVERED_EXIT_CODE suppresses the dispatch. These pin each
 * code at the process level, because a future edit that flips them — or drops
 * the empty-SHA guard — would leave an automation PR with no `CI Gate` while
 * every predicate test above still passed.
 */
describe("ci-dispatch-needed CLI exit codes", () => {
  /** Runs the CLI with a stub `gh` first on PATH. Returns its exit code. */
  function runCli(ghScript, args) {
    const dir = mkdtempSync(join(tmpdir(), "ci-dispatch-needed-"));
    try {
      const stub = join(dir, "gh");
      writeFileSync(stub, ghScript, { mode: 0o755 });
      const result = spawnSync(process.execPath, [script, ...args], {
        env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` },
        encoding: "utf-8",
      });
      return result.status;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const fast = ["--repo", "o/r", "--timeout-seconds", "1", "--interval-seconds", "1"];

  it("exits with the covered code when a gate-reporting pull_request run covers the SHA", () => {
    expect(runCli(COVERED, [...fast, "--sha", "abc123"])).toBe(COVERED_EXIT_CODE);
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

/**
 * The other half: each workflow's dispatch step, executed as the runner would,
 * against a copy of the script in an otherwise empty checkout. Node itself
 * exits 1 for a throw, a missing module and a syntax error, so a "covered" code
 * it can emit on its own would turn a broken guard into a PR with no `CI Gate`.
 */
describe("ci-dispatch-needed workflow steps", () => {
  const workflowDir = fileURLToPath(new URL("../../.github/workflows", import.meta.url));
  const workflows = [
    "acmm-regression.yml",
    "shipped-features-snapshot.yml",
    "visual-baseline-regen.yml",
  ];

  function dispatchStep(workflow) {
    const { jobs } = load(readFileSync(join(workflowDir, workflow), "utf-8"));
    return Object.values(jobs)
      .flatMap((job) => job.steps ?? [])
      .find((step) => step.run?.includes("ci-dispatch-needed.mjs")).run;
  }

  /**
   * Runs one step with a stub `gh` that records `gh workflow run` and answers
   * `gh api` as a covered SHA. `install` puts the script in the checkout.
   */
  function dispatches(workflow, install) {
    const dir = mkdtempSync(join(tmpdir(), "ci-dispatch-step-"));
    try {
      mkdirSync(join(dir, "scripts"));
      install(join(dir, "scripts", "ci-dispatch-needed.mjs"));
      const log = join(dir, "dispatched.log");
      const recordDispatch = `if [ "$1" = workflow ]; then echo "$@" >> "${log}"; exit 0; fi`;
      writeFileSync(join(dir, "gh"), COVERED.replace("\n", `\n${recordDispatch}\n`), {
        mode: 0o755,
      });
      writeFileSync(join(dir, "step.sh"), dispatchStep(workflow));
      writeFileSync(log, "");
      const result = spawnSync("bash", ["-e", "step.sh"], {
        cwd: dir,
        env: {
          ...process.env,
          PATH: [dir, dirname(process.execPath), process.env.PATH].join(delimiter),
          REPO: "o/r",
          HEAD_SHA: "abc123",
          BRANCH: "automation/branch",
        },
        encoding: "utf-8",
      });
      expect(result.status, result.stderr).toBe(0);
      return readFileSync(log, "utf-8").includes("workflow run ci.yml");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const crashes = [
    ["a missing script", () => {}],
    ["a syntax error", (path) => writeFileSync(path, "const = ;\n")],
    ["a missing module", (path) => writeFileSync(path, 'import "./nope.mjs";\n')],
    ["an uncaught throw", (path) => writeFileSync(path, 'throw new Error("boom");\n')],
  ];

  it("covers every workflow that calls the script", () => {
    const callers = readdirSync(workflowDir).filter((file) =>
      readFileSync(join(workflowDir, file), "utf-8").includes("ci-dispatch-needed.mjs")
    );
    expect(callers.sort()).toEqual(workflows);
  });

  describe.each(workflows)("%s", (workflow) => {
    it.each(crashes)("still dispatches on %s", (_name, install) => {
      expect(dispatches(workflow, install)).toBe(true);
    });

    it("skips the dispatch when the script reports the SHA covered", () => {
      expect(dispatches(workflow, (path) => copyFileSync(script, path))).toBe(false);
    });

    it("compares against the script's covered code", () => {
      expect(dispatchStep(workflow)).toContain(`[ "$rc" -ne ${COVERED_EXIT_CODE} ]`);
    });
  });
});
