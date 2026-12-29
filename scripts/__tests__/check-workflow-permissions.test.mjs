/**
 * Guard for #12071: every workflow declares a top-level `permissions:` block
 * and none pairs `pull_request_target` with a checkout of the PR head.
 * Existing gaps are tolerated only via the ratchet allowlist (ADR-066).
 */

import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorkflow } from "../check-workflow-permissions.mjs";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "check-workflow-permissions.mjs"
);

const CLEAN = `name: clean
on: [push]
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@0000000000000000000000000000000000000000
`;

const NO_PERMISSIONS = CLEAN.replace("permissions:\n  contents: read\n", "");

const PRT_HEAD_CHECKOUT = `name: prt
on:
  pull_request_target:
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@0000000000000000000000000000000000000000
        with:
          ref: \${{ github.event.pull_request.head.sha }}
`;

const PRT_BASE_CHECKOUT = PRT_HEAD_CHECKOUT.replace(
  "          ref: ${{ github.event.pull_request.head.sha }}\n",
  "          ref: main\n"
);

const dirs = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

function fixture(workflows, allowlist) {
  const root = mkdtempSync(join(tmpdir(), "wf-permissions-"));
  dirs.push(root);
  mkdirSync(join(root, ".github", "workflows"), { recursive: true });
  mkdirSync(join(root, "scripts"), { recursive: true });
  for (const [name, text] of Object.entries(workflows)) {
    writeFileSync(join(root, ".github", "workflows", name), text);
  }
  if (allowlist) {
    writeFileSync(
      join(root, "scripts", "workflow-permissions-allowlist.json"),
      JSON.stringify(allowlist)
    );
  }
  return root;
}

function run(root) {
  try {
    const stdout = execFileSync("node", [SCRIPT, "--root", root], {
      encoding: "utf-8",
      stdio: "pipe",
    });
    return { code: 0, out: stdout };
  } catch (error) {
    return { code: error.status, out: `${error.stdout}${error.stderr}` };
  }
}

describe("checkWorkflow", () => {
  it("passes a workflow that declares permissions", () => {
    expect(checkWorkflow("a.yml", CLEAN)).toEqual([]);
  });

  it("flags a missing top-level permissions block", () => {
    expect(checkWorkflow("a.yml", NO_PERMISSIONS)).toEqual([
      expect.objectContaining({
        rule: "permissions-missing",
        file: "a.yml",
        identifier: "workflow",
      }),
    ]);
  });

  it("accepts an explicit empty permissions block", () => {
    expect(checkWorkflow("a.yml", CLEAN.replace("  contents: read", "  {}"))).toEqual([]);
  });

  it("flags pull_request_target with a PR-head checkout", () => {
    expect(checkWorkflow("a.yml", PRT_HEAD_CHECKOUT)).toEqual([
      expect.objectContaining({ rule: "pr-target-head-checkout", identifier: "workflow" }),
    ]);
  });

  it("allows pull_request_target that checks out the base", () => {
    expect(checkWorkflow("a.yml", PRT_BASE_CHECKOUT)).toEqual([]);
  });

  it("flags a pull_request_target checkout of the refs/pull merge ref", () => {
    const text = PRT_HEAD_CHECKOUT.replace(
      "${{ github.event.pull_request.head.sha }}",
      "refs/pull/${{ github.event.number }}/merge"
    );
    expect(checkWorkflow("a.yml", text)).toEqual([
      expect.objectContaining({ rule: "pr-target-head-checkout", identifier: "workflow" }),
    ]);
  });

  it("flags a pull_request_target step that runs gh pr checkout", () => {
    const text = PRT_BASE_CHECKOUT.replace(
      / {6}- uses: actions\/checkout[^\n]*\n {8}with:\n {10}ref: main\n/,
      "      - run: gh pr checkout ${{ github.event.number }}\n"
    );
    expect(text).toContain("gh pr checkout");
    expect(checkWorkflow("a.yml", text)).toEqual([
      expect.objectContaining({ rule: "pr-target-head-checkout", identifier: "workflow" }),
    ]);
  });

  it("allows a pull_request_target step that fetches refs/pull/N/head as data", () => {
    const text = PRT_BASE_CHECKOUT.concat(
      '      - run: git fetch --no-tags origin "refs/pull/${PR_NUMBER}/head"\n'
    );
    expect(checkWorkflow("a.yml", text)).toEqual([]);
  });

  it("does not flag gh pr checkout on a plain pull_request trigger", () => {
    const text = CLEAN.replace("[push]", "[pull_request]").concat(
      "      - run: gh pr checkout 1\n"
    );
    expect(checkWorkflow("a.yml", text)).toEqual([]);
  });

  it("flags permissions: write-all at the top level", () => {
    const text = CLEAN.replace("permissions:\n  contents: read\n", "permissions: write-all\n");
    expect(checkWorkflow("a.yml", text)).toEqual([
      expect.objectContaining({ rule: "permissions-write-all", identifier: "workflow" }),
    ]);
  });

  it("flags permissions: write-all on a job", () => {
    const text = CLEAN.replace(
      "    runs-on: ubuntu-latest\n",
      "    runs-on: ubuntu-latest\n    permissions: write-all\n"
    );
    expect(checkWorkflow("a.yml", text)).toEqual([
      expect.objectContaining({ rule: "permissions-write-all", identifier: "workflow" }),
    ]);
  });

  it("does not flag a PR-head checkout on a plain pull_request trigger", () => {
    const text = PRT_HEAD_CHECKOUT.replace("pull_request_target", "pull_request");
    expect(checkWorkflow("a.yml", text)).toEqual([]);
  });
});

/** A workflow_run workflow following `CI`, with one job built from `condition` and `step`. */
function followsCi({ condition, step = "run: echo ok" }) {
  return `name: follower
on:
  workflow_run:
    workflows: [CI]
    types: [completed]
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-latest
    if: ${condition}
    steps:
      - ${step}
`;
}

const SAME_REPO = "github.event.workflow_run.head_repository.full_name == github.repository";
const RUN_HEAD_CHECKOUT = `uses: actions/checkout@0000000000000000000000000000000000000000
        with:
          ref: \${{ github.event.workflow_run.head_sha }}`;
const RUN_ARTIFACT_DOWNLOAD = `uses: actions/download-artifact@0000000000000000000000000000000000000000
        with:
          run-id: \${{ github.event.workflow_run.id }}`;

const rulesFor = (options, forkTriggered) =>
  checkWorkflow("follower.yml", followsCi(options), forkTriggered).map((f) => f.rule);

describe("workflow_run after a fork PR's run (#14618)", () => {
  it.each([
    ["a head checkout", RUN_HEAD_CHECKOUT],
    ["an artifact download", RUN_ARTIFACT_DOWNLOAD],
    ["gh run download", 'run: gh run download "$RUN_ID"'],
    ["gh pr checkout", 'run: gh pr checkout "$PR"'],
    ["a git checkout of the head", "run: git checkout ${{ github.event.workflow_run.head_sha }}"],
  ])("flags %s that a branch name alone guards", (_name, step) => {
    const condition = "github.event.workflow_run.head_branch == 'main'";
    expect(rulesFor({ condition, step })).toContain("workflow-run-untrusted-code");
  });

  it.each([
    SAME_REPO,
    `\${{ github.event.workflow_run.conclusion == 'success' && ${SAME_REPO} }}`,
    `github.event_name == 'workflow_dispatch' || (github.event_name == 'workflow_run' && ${SAME_REPO})`,
  ])("accepts the head checkout when the job is limited to this repo: %s", (condition) => {
    expect(rulesFor({ condition, step: RUN_HEAD_CHECKOUT })).toEqual([]);
  });

  it.each([
    `${SAME_REPO} || github.event.workflow_run.conclusion == 'success'`,
    `github.event.workflow_run.conclusion == 'success' && (${SAME_REPO} || github.actor == 'x')`,
    "github.event.workflow_run.head_repository.full_name != github.repository",
  ])("flags the head checkout when the repo check can be bypassed: %s", (condition) => {
    expect(rulesFor({ condition, step: RUN_HEAD_CHECKOUT })).toContain(
      "workflow-run-untrusted-code"
    );
  });

  it("flags a job that never looks at the head repository, whatever it runs", () => {
    expect(rulesFor({ condition: "github.event.workflow_run.conclusion == 'failure'" })).toEqual([
      "workflow-run-fork-unchecked",
    ]);
  });

  it("flags one alternative that skips the head repository check", () => {
    const condition = `(github.event_name == 'workflow_run' && ${SAME_REPO}) || (github.event_name == 'workflow_run' && github.event.workflow_run.event != 'push')`;
    expect(rulesFor({ condition })).toEqual(["workflow-run-fork-unchecked"]);
  });

  it("accepts a job that acts on fork runs on purpose without running their code", () => {
    const condition =
      "github.event.workflow_run.head_repository.full_name != github.repository || github.event_name == 'schedule'";
    expect(rulesFor({ condition })).toEqual([]);
  });

  it("does not split on || inside a string", () => {
    const condition = `${SAME_REPO} && github.event.workflow_run.name != 'a || b'`;
    expect(rulesFor({ condition, step: RUN_HEAD_CHECKOUT })).toEqual([]);
  });

  it("ignores a workflow_run whose upstream never runs for a PR", () => {
    const condition = "github.event.workflow_run.conclusion == 'success'";
    const options = { condition, step: RUN_HEAD_CHECKOUT };
    expect(rulesFor(options, new Set(["Other"]))).toEqual([]);
    expect(rulesFor(options, new Set(["CI"]))).not.toEqual([]);
  });
});

describe("check-workflow-permissions CLI", () => {
  it("fails a workflow without permissions unless allowlisted", () => {
    const result = run(fixture({ "a.yml": NO_PERMISSIONS }));
    expect(result.code).toBe(1);
    expect(result.out).toContain("a.yml");
  });

  it("passes when the gap is allowlisted", () => {
    const root = fixture(
      { "a.yml": NO_PERMISSIONS },
      { "permissions-missing": { "a.yml": ["workflow"] } }
    );
    expect(run(root).code).toBe(0);
  });

  it("fails a stale entry for a workflow that now declares permissions", () => {
    const root = fixture({ "a.yml": CLEAN }, { "permissions-missing": { "a.yml": ["workflow"] } });
    const result = run(root);
    expect(result.code).toBe(1);
    expect(result.out).toContain("no longer matches");
  });

  it("passes a clean tree with no allowlist file", () => {
    expect(run(fixture({ "a.yml": CLEAN })).code).toBe(0);
  });

  it("reads each upstream's triggers to decide whether a fork can reach the workflow_run", () => {
    const follower = followsCi({ condition: "github.event.workflow_run.conclusion == 'failure'" });
    const upstream = CLEAN.replace("name: clean", "name: CI");
    expect(run(fixture({ "ci.yml": upstream, "follower.yml": follower })).code).toBe(0);
    const onPr = upstream.replace("on: [push]", "on: [push, pull_request]");
    const failed = run(fixture({ "ci.yml": onPr, "follower.yml": follower }));
    expect(failed.code).toBe(1);
    expect(failed.out).toContain("workflow-run-fork-unchecked");
  });
});
