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
