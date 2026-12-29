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

const SAME_REPO = "github.event.workflow_run.head_repository.full_name == github.repository";

/** A workflow that follows CI. `condition` is the job's `if`, `steps` its steps. */
const followsCi = (condition, steps = "      - run: echo hi\n") => `name: follower
on:
  workflow_run:
    workflows: ["CI"]
    types: [completed]
    branches: [main]
  schedule:
    - cron: "0 0 * * *"
permissions:
  contents: read
jobs:
  build:
${condition ? `    if: ${condition}\n` : ""}    runs-on: ubuntu-latest
    steps:
${steps}`;

const RUN_HEAD_CHECKOUT = `      - uses: actions/checkout@0000000000000000000000000000000000000000
        with:
          ref: \${{ github.event.workflow_run.head_sha }}
`;

const CI_ON_PRS = CLEAN.replace("name: clean", "name: CI").replace("[push]", "[pull_request]");
const CI_ON_PUSH = CLEAN.replace("name: clean", "name: CI");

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

  describe("workflow_run (#14618)", () => {
    const rules = (text) => checkWorkflow("a.yml", text).map((f) => f.rule);

    it.each([
      ["no condition", null],
      ["a success check only", "github.event.workflow_run.conclusion == 'success'"],
      ["a branch name", "github.event.workflow_run.head_branch == 'main'"],
      ["one guarded arm of two", `(${SAME_REPO}) || github.event.workflow_run.name == 'CI'`],
      [
        "an unguarded branch inside parentheses",
        `\${{ !cancelled() && ((github.event.workflow_run.name != 'CI' && ${SAME_REPO}) || github.event.workflow_run.name == 'CI') }}`,
      ],
      ["a guard any other result can replace", `(${SAME_REPO} || always())`],
      [
        "one arm for forks and one unguarded",
        `(always() && ${SAME_REPO.replace("==", "!=")}) || always()`,
      ],
      ["a negated fork check", `\${{ !(${SAME_REPO.replace("==", "!=")} && always()) }}`],
      ["a negated guard", `\${{ !(${SAME_REPO}) }}`],
      ["another trigger negated", "${{ !(github.event_name == 'schedule') }}"],
    ])("flags a job that can follow a fork's run with %s", (_name, condition) => {
      expect(rules(followsCi(condition))).toEqual(["workflow-run-fork-guard"]);
    });

    it.each([
      ["the same repo", SAME_REPO],
      ["a push", "github.event.workflow_run.event == 'push'"],
      ["another trigger", "github.event_name == 'schedule'"],
      ["the same repo ahead of an inner choice", `${SAME_REPO} && (always() || failure())`],
      ["forks, handled on purpose", SAME_REPO.replace("==", "!=")],
      [
        "forks or Dependabot, handled on purpose",
        `always() && (${SAME_REPO.replace("==", "!=")} || github.event.workflow_run.actor.login == 'dependabot[bot]')`,
      ],
      [
        "the same repo in every workflow_run arm",
        `\${{ (github.event_name == 'workflow_run' && ${SAME_REPO}) || github.event_name == 'schedule' }}`,
      ],
    ])("allows a job limited to %s", (_name, condition) => {
      expect(rules(followsCi(condition))).toEqual([]);
    });

    it.each([
      ["checks out the run's commit", RUN_HEAD_CHECKOUT],
      [
        "downloads the run's artifact",
        "      - uses: actions/download-artifact@0\n        with:\n          run-id: ${{ github.event.workflow_run.id }}\n",
      ],
      ["runs gh run download", '      - run: gh run download "$RUN_ID"\n'],
      ["runs gh pr checkout", "      - run: gh pr checkout 1\n"],
      [
        "fetches the run's commit through an env var",
        '      - run: git fetch origin "$HEAD_SHA"\n        env:\n          HEAD_SHA: ${{ github.event.workflow_run.head_sha }}\n',
      ],
      [
        "checks out an env var holding the run's commit",
        "      - uses: actions/checkout@0\n        with:\n          ref: ${{ env.HEAD_SHA }}\n        env:\n          HEAD_SHA: ${{ github.event.workflow_run.head_sha }}\n",
      ],
    ])("flags a job that takes a fork's run on purpose and %s", (_name, steps) => {
      const forks = SAME_REPO.replace("==", "!=");
      expect(rules(followsCi(forks, steps))).toEqual(["workflow-run-fork-code"]);
      expect(rules(followsCi(SAME_REPO, steps))).toEqual([]);
    });

    it("reads whether the followed workflow runs on pull requests", () => {
      const follower = followsCi(null, RUN_HEAD_CHECKOUT);
      const onPush = run(fixture({ "ci.yml": CI_ON_PUSH, "f.yml": follower }));
      expect(onPush.code).toBe(0);
      const onPrs = run(fixture({ "ci.yml": CI_ON_PRS, "f.yml": follower }));
      expect(onPrs.code).toBe(1);
      expect(onPrs.out).toContain("workflow-run-fork-guard");
      expect(onPrs.out).toContain("workflow-run-fork-code");
    });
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
});
