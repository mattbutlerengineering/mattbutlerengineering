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

import { COVERED_EXIT_CODE, hasTierLabel, needsTierDispatch } from "../tier-dispatch-needed.mjs";

describe("hasTierLabel", () => {
  it("matches tier:* labels as strings or REST label objects", () => {
    expect(hasTierLabel(["tier:trivial"])).toBe(true);
    expect(hasTierLabel([{ name: "auto-merge" }, { name: "tier:standard" }])).toBe(true);
  });

  it("returns false when no tier:* label is present or input is missing", () => {
    expect(hasTierLabel([])).toBe(false);
    expect(hasTierLabel(["auto-merge", "agent-authored"])).toBe(false);
    expect(hasTierLabel([{ name: "priority:critical" }])).toBe(false);
    expect(hasTierLabel(undefined)).toBe(false);
  });
});

describe("needsTierDispatch", () => {
  it("needs a dispatch when the SHA has no tier-classifier run at all", () => {
    expect(needsTierDispatch([])).toBe(true);
  });

  it("needs a dispatch when the only runs came from a dispatch", () => {
    expect(needsTierDispatch([{ event: "workflow_dispatch", conclusion: null, jobCount: 1 }])).toBe(
      true
    );
  });

  it("does NOT need a dispatch when a pull_request_target run is running jobs", () => {
    expect(
      needsTierDispatch([
        { event: "pull_request_target", status: "in_progress", conclusion: null, jobCount: 1 },
      ])
    ).toBe(false);
  });

  it("does NOT need a dispatch when a pull_request_target run already succeeded", () => {
    expect(
      needsTierDispatch([
        { event: "pull_request_target", status: "completed", conclusion: "success", jobCount: 1 },
      ])
    ).toBe(false);
  });

  it("needs a dispatch when a pull_request_target run FAILED (unlike CI, it leaves no tier label)", () => {
    expect(
      needsTierDispatch([
        { event: "pull_request_target", status: "completed", conclusion: "failure", jobCount: 1 },
      ])
    ).toBe(true);
  });

  it("needs a dispatch when a pull_request_target run was CANCELLED", () => {
    expect(
      needsTierDispatch([
        { event: "pull_request_target", status: "completed", conclusion: "cancelled", jobCount: 1 },
      ])
    ).toBe(true);
  });

  it("needs a dispatch when a pull_request_target run is parked at action_required", () => {
    expect(
      needsTierDispatch([
        { event: "pull_request_target", status: "action_required", conclusion: null, jobCount: 1 },
      ])
    ).toBe(true);
  });

  it("needs a dispatch when a pull_request_target run has zero jobs", () => {
    expect(
      needsTierDispatch([
        { event: "pull_request_target", status: "completed", conclusion: "success", jobCount: 0 },
      ])
    ).toBe(true);
  });

  it("needs a dispatch when a pull_request_target run's job count is unknown", () => {
    expect(needsTierDispatch([{ event: "pull_request_target", conclusion: null }])).toBe(true);
  });

  it("takes a live pull_request_target run even when a cancelled one precedes it", () => {
    expect(
      needsTierDispatch([
        { event: "pull_request_target", status: "completed", conclusion: "cancelled", jobCount: 1 },
        { event: "pull_request_target", status: "in_progress", conclusion: null, jobCount: 1 },
      ])
    ).toBe(false);
  });

  it("fails safe on a non-array: dispatch rather than risk no tier label", () => {
    expect(needsTierDispatch(undefined)).toBe(true);
    expect(needsTierDispatch(null)).toBe(true);
  });
});

const LABELED_PR = `#!/bin/sh
case "$2" in
  *"/pulls/"*) echo '{"head": {"sha": "abc123"}, "labels": [{"name": "tier:standard"}]}' ;;
  *) echo '{"workflow_runs": []}' ;;
esac
`;

const COVERED_RUN = `#!/bin/sh
case "$2" in
  *"/pulls/"*) echo '{"head": {"sha": "abc123"}, "labels": []}' ;;
  *"/jobs"*) echo '{"total_count": 1}' ;;
  *) echo '{"workflow_runs": [{"id": 1, "event": "pull_request_target", "status": "in_progress", "conclusion": null}]}' ;;
esac
`;

const FAILED_RUN = `#!/bin/sh
case "$2" in
  *"/pulls/"*) echo '{"head": {"sha": "abc123"}, "labels": []}' ;;
  *"/jobs"*) echo '{"total_count": 1}' ;;
  *) echo '{"workflow_runs": [{"id": 1, "event": "pull_request_target", "status": "completed", "conclusion": "failure"}]}' ;;
esac
`;

const ZERO_JOB_RUN = `#!/bin/sh
case "$2" in
  *"/pulls/"*) echo '{"head": {"sha": "abc123"}, "labels": []}' ;;
  *"/jobs"*) echo '{"total_count": 0}' ;;
  *) echo '{"workflow_runs": [{"id": 1, "event": "pull_request_target", "status": "in_progress", "conclusion": null}]}' ;;
esac
`;

const ACTION_REQUIRED_RUN = `#!/bin/sh
case "$2" in
  *"/pulls/"*) echo '{"head": {"sha": "abc123"}, "labels": []}' ;;
  *"/jobs"*) echo '{"total_count": 1}' ;;
  *) echo '{"workflow_runs": [{"id": 1, "event": "pull_request_target", "status": "action_required", "conclusion": null}]}' ;;
esac
`;

const EMPTY_RUNS = `#!/bin/sh
case "$2" in
  *"/pulls/"*) echo '{"head": {"sha": "abc123"}, "labels": []}' ;;
  *) echo '{"workflow_runs": []}' ;;
esac
`;

const BROKEN = `#!/bin/sh
echo "gh: boom" >&2
exit 1
`;

const script = fileURLToPath(new URL("../tier-dispatch-needed.mjs", import.meta.url));

describe("tier-dispatch-needed CLI exit codes", () => {
  function runCli(ghScript, args) {
    const dir = mkdtempSync(join(tmpdir(), "tier-dispatch-needed-"));
    try {
      writeFileSync(join(dir, "gh"), ghScript, { mode: 0o755 });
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

  it("exits with the covered code immediately when the PR already has a tier:* label", () => {
    expect(runCli(LABELED_PR, [...fast, "--pr", "13090"])).toBe(COVERED_EXIT_CODE);
  });

  it("exits with the covered code when a healthy pull_request_target run covers the head SHA", () => {
    expect(runCli(COVERED_RUN, [...fast, "--pr", "13090"])).toBe(COVERED_EXIT_CODE);
  });

  it("exits 0 when the only pull_request_target run failed", () => {
    expect(runCli(FAILED_RUN, [...fast, "--pr", "13090"])).toBe(0);
  });

  it("exits 0 when the only pull_request_target run ran zero jobs", () => {
    expect(runCli(ZERO_JOB_RUN, [...fast, "--pr", "13090"])).toBe(0);
  });

  it("exits 0 when the only pull_request_target run is parked at action_required", () => {
    expect(runCli(ACTION_REQUIRED_RUN, [...fast, "--pr", "13090"])).toBe(0);
  });

  it("exits 0 when the gh call fails, so a broken guard still dispatches", () => {
    expect(runCli(BROKEN, [...fast, "--pr", "13090"])).toBe(0);
  });

  it("exits 0 when no --pr is given, rather than suppressing on a missing input", () => {
    expect(runCli(LABELED_PR, ["--repo", "o/r"])).toBe(0);
  });

  it("terminates rather than hanging when nothing ever covers the PR", () => {
    expect(runCli(EMPTY_RUNS, [...fast, "--pr", "13090"])).toBe(0);
  });
});

describe("tier-dispatch-needed workflow steps", () => {
  const workflowDir = fileURLToPath(new URL("../../.github/workflows", import.meta.url));
  const allCallers = [
    "acmm-regression.yml",
    "auto-qa-tune.yml",
    "auto-rollback.yml",
    "changelog.yml",
    "docs-audit.yml",
    "drift-fix.yml",
    "revert-watchdog.yml",
    "shipped-features-snapshot.yml",
  ];
  const standaloneStepWorkflows = [
    "acmm-regression.yml",
    "auto-qa-tune.yml",
    "docs-audit.yml",
    "drift-fix.yml",
    "shipped-features-snapshot.yml",
  ];

  function dispatchStep(workflow) {
    const { jobs } = load(readFileSync(join(workflowDir, workflow), "utf-8"));
    return Object.values(jobs)
      .flatMap((job) => job.steps ?? [])
      .find((step) => step.run?.includes("tier-dispatch-needed.mjs")).run;
  }

  function dispatches(workflow, install, ghResponse = COVERED_RUN) {
    const dir = mkdtempSync(join(tmpdir(), "tier-dispatch-step-"));
    try {
      mkdirSync(join(dir, "scripts"));
      install(join(dir, "scripts", "tier-dispatch-needed.mjs"));
      const log = join(dir, "dispatched.log");
      const recordDispatch = `if [ "$1" = workflow ]; then echo "$@" >> "${log}"; exit 0; fi`;
      writeFileSync(join(dir, "gh"), ghResponse.replace("\n", `\n${recordDispatch}\n`), {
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
          PR_NUMBER: "13090",
        },
        encoding: "utf-8",
      });
      expect(result.status, result.stderr).toBe(0);
      return readFileSync(log, "utf-8").includes("workflow run tier-classifier.yml");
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
      readFileSync(join(workflowDir, file), "utf-8").includes("tier-dispatch-needed.mjs")
    );
    expect(callers.sort()).toEqual(allCallers);
  });

  describe.each(standaloneStepWorkflows)("%s", (workflow) => {
    it.each(crashes)("still dispatches on %s", (_name, install) => {
      expect(dispatches(workflow, install)).toBe(true);
    });

    it("skips the dispatch when the PR already has a tier:* label", () => {
      expect(dispatches(workflow, (path) => copyFileSync(script, path), LABELED_PR)).toBe(false);
    });

    it("skips the dispatch when a healthy pull_request_target run covers the PR", () => {
      expect(dispatches(workflow, (path) => copyFileSync(script, path), COVERED_RUN)).toBe(false);
    });

    it("compares against the script's covered code", () => {
      expect(dispatchStep(workflow)).toContain(`[ "$rc" -ne ${COVERED_EXIT_CODE} ]`);
    });
  });
});
