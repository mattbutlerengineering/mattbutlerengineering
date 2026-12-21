/**
 * Guard for #12083: every workflow's jobs set `timeout-minutes`, every
 * workflow sets a non-`write-all` top-level `permissions:`, and every
 * `pull_request`/`push` workflow has a `concurrency:` group. Existing gaps are
 * tolerated only via the ratchet allowlist (ADR-064).
 */

import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorkflow, applyAllowlist } from "../check-workflow-hygiene.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "check-workflow-hygiene.mjs");

const CLEAN = `name: clean
on: [push]
permissions:
  contents: read
concurrency:
  group: clean
jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - run: echo hi
`;

const NO_TIMEOUT = CLEAN.replace("    timeout-minutes: 5\n", "");
const WRITE_ALL = CLEAN.replace("  contents: read", "  write-all").replace(
  "permissions:\n  write-all",
  "permissions: write-all"
);
const NO_PERMISSIONS = CLEAN.replace("permissions:\n  contents: read\n", "");
const NO_CONCURRENCY = CLEAN.replace("concurrency:\n  group: clean\n", "");
const SCHEDULE_ONLY = NO_CONCURRENCY.replace(
  "on: [push]",
  "on:\n  schedule:\n    - cron: '0 0 * * *'"
);
const REUSABLE_CALL = `name: caller
on: [push]
permissions:
  contents: read
concurrency:
  group: caller
jobs:
  call:
    uses: ./.github/workflows/clean.yml
`;

const dirs = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

function fixture(workflows, allowlist) {
  const root = mkdtempSync(join(tmpdir(), "wf-hygiene-"));
  dirs.push(root);
  mkdirSync(join(root, ".github", "workflows"), { recursive: true });
  mkdirSync(join(root, "scripts"), { recursive: true });
  for (const [name, text] of Object.entries(workflows)) {
    writeFileSync(join(root, ".github", "workflows", name), text);
  }
  if (allowlist) {
    writeFileSync(
      join(root, "scripts", "workflow-hygiene-allowlist.json"),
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
  it("passes a clean workflow", () => {
    expect(checkWorkflow("a.yml", CLEAN)).toEqual([]);
  });

  it("flags a job without timeout-minutes with file, job and rule", () => {
    expect(checkWorkflow("a.yml", NO_TIMEOUT)).toEqual([
      expect.objectContaining({ rule: "job-timeout", file: "a.yml", identifier: "build" }),
    ]);
  });

  it("flags permissions: write-all", () => {
    expect(checkWorkflow("a.yml", WRITE_ALL)).toEqual([
      expect.objectContaining({ rule: "permissions-write-all", identifier: "workflow" }),
    ]);
  });

  it("flags write-all at job level by job id", () => {
    const text = CLEAN.replace(
      "    timeout-minutes: 5",
      "    timeout-minutes: 5\n    permissions: write-all"
    );
    expect(checkWorkflow("a.yml", text)).toEqual([
      expect.objectContaining({ rule: "permissions-write-all", identifier: "build" }),
    ]);
  });

  it("flags a missing top-level permissions block", () => {
    expect(checkWorkflow("a.yml", NO_PERMISSIONS)).toEqual([
      expect.objectContaining({ rule: "permissions-missing", identifier: "workflow" }),
    ]);
  });

  it("flags a push workflow without concurrency", () => {
    expect(checkWorkflow("a.yml", NO_CONCURRENCY)).toEqual([
      expect.objectContaining({ rule: "concurrency-missing", identifier: "workflow" }),
    ]);
  });

  it("flags a pull_request_target workflow without concurrency and passes once set", () => {
    const prTargetNoConc = NO_CONCURRENCY.replace("on: [push]", "on: [pull_request_target]");
    expect(checkWorkflow("a.yml", prTargetNoConc)).toEqual([
      expect.objectContaining({ rule: "concurrency-missing", identifier: "workflow" }),
    ]);

    const prTargetWithConc = CLEAN.replace("on: [push]", "on: [pull_request_target]");
    expect(checkWorkflow("a.yml", prTargetWithConc)).toEqual([]);
  });

  it("does not require concurrency on schedule-only workflows", () => {
    expect(checkWorkflow("a.yml", SCHEDULE_ONLY)).toEqual([]);
  });

  it("does not require timeout-minutes on reusable-workflow call jobs", () => {
    expect(checkWorkflow("a.yml", REUSABLE_CALL)).toEqual([]);
  });
});

describe("applyAllowlist", () => {
  const finding = { rule: "job-timeout", file: "a.yml", identifier: "build", message: "m" };

  it("tolerates an allowlisted gap", () => {
    const result = applyAllowlist([finding], { "job-timeout": { "a.yml": ["build"] } });
    expect(result).toEqual({ newViolations: [], staleEntries: [] });
  });

  it("fails a new gap in an already-allowlisted file (per rule and identifier)", () => {
    const other = { ...finding, identifier: "test" };
    const result = applyAllowlist([finding, other], { "job-timeout": { "a.yml": ["build"] } });
    expect(result.newViolations).toEqual([other]);
  });

  it("reports an allowlist entry for a gap that no longer exists", () => {
    const result = applyAllowlist([], { "job-timeout": { "a.yml": ["build"] } });
    expect(result.staleEntries).toEqual([
      { rule: "job-timeout", file: "a.yml", identifier: "build" },
    ]);
  });
});

describe("CLI", () => {
  it("exits 0 on a clean fixture tree", () => {
    expect(run(fixture({ "clean.yml": CLEAN })).code).toBe(0);
  });

  it("exits 1 naming file, job and rule for a missing timeout", () => {
    const { code, out } = run(fixture({ "clean.yml": CLEAN, "slow.yml": NO_TIMEOUT }));
    expect(code).toBe(1);
    expect(out).toContain("slow.yml");
    expect(out).toContain("build");
    expect(out).toContain("job-timeout");
  });

  it("exits 1 for write-all", () => {
    const { code, out } = run(fixture({ "clean.yml": CLEAN, "wide.yml": WRITE_ALL }));
    expect(code).toBe(1);
    expect(out).toContain("permissions-write-all");
  });

  it("exits 0 when the gaps are allowlisted", () => {
    const root = fixture(
      { "slow.yml": NO_TIMEOUT },
      { _comment: "x", "job-timeout": { "slow.yml": ["build"] } }
    );
    expect(run(root).code).toBe(0);
  });

  it("exits 1 for a stale allowlist entry", () => {
    const root = fixture({ "clean.yml": CLEAN }, { "job-timeout": { "clean.yml": ["build"] } });
    const { code, out } = run(root);
    expect(code).toBe(1);
    expect(out).toContain("no longer matches");
  });
});

describe("real tree", () => {
  it("passes with the committed allowlist", () => {
    const repoRoot = join(dirname(SCRIPT), "..");
    expect(run(repoRoot).code).toBe(0);
  });
});
