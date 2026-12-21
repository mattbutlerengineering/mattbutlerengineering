import { describe, it, expect } from "vitest";
import {
  isProtectedLocalBranch,
  parseLocalBranches,
  parseWorktreeBranches,
  planLocalBranchCleanup,
  formatLocalCleanupSummary,
} from "../cleanup-local-branches.mjs";

describe("isProtectedLocalBranch", () => {
  it("protects main, production, release/*, and state branches", () => {
    for (const branch of [
      "main",
      "production",
      "release/1.2.3",
      "metrics-data",
      "ui-quality/ledger",
      "circuit-breaker-state",
    ]) {
      expect(isProtectedLocalBranch(branch)).toBe(true);
    }
    expect(isProtectedLocalBranch("fix/something")).toBe(false);
  });
});

describe("parseWorktreeBranches", () => {
  it("parses branch refs from git worktree list --porcelain output", () => {
    const output = [
      "worktree /repo",
      "HEAD abc123",
      "branch refs/heads/main",
      "",
      "worktree /tmp/wt-1",
      "HEAD def456",
      "branch refs/heads/feat/my-feature",
      "",
      "worktree /tmp/wt-detached",
      "HEAD 789012",
      "detached",
      "",
    ].join("\n");

    expect(parseWorktreeBranches(output)).toEqual(new Set(["main", "feat/my-feature"]));
  });
});

describe("parseLocalBranches", () => {
  it("parses branch names and detects [gone] upstream tracking status", () => {
    const output = [
      "main\t",
      "feat/merged-squash\t[gone]",
      "feat/still-remote\t[ahead 1]",
      "chore/no-upstream\t",
    ].join("\n");

    expect(parseLocalBranches(output)).toEqual([
      { name: "main", upstreamGone: false },
      { name: "feat/merged-squash", upstreamGone: true },
      { name: "feat/still-remote", upstreamGone: false },
      { name: "chore/no-upstream", upstreamGone: false },
    ]);
  });
});

describe("planLocalBranchCleanup", () => {
  it("protects protected, current, and worktree-checked-out branches", () => {
    const plan = planLocalBranchCleanup({
      branches: [
        { name: "main", upstreamGone: true },
        { name: "production", upstreamGone: true },
        { name: "release/2.0", upstreamGone: true },
        { name: "metrics-data", upstreamGone: true },
        { name: "ui-quality/ledger", upstreamGone: true },
        { name: "circuit-breaker-state", upstreamGone: true },
        { name: "feat/current", upstreamGone: true },
        { name: "feat/in-wt", upstreamGone: true },
      ],
      currentBranch: "feat/current",
      worktreeBranches: new Set(["main", "feat/in-wt"]),
      mergedBranches: new Set(["main", "feat/current", "feat/in-wt"]),
    });

    expect(plan.toDelete).toEqual([]);
    expect(plan.retained).toEqual([
      { name: "main", reason: "protected" },
      { name: "production", reason: "protected" },
      { name: "release/2.0", reason: "protected" },
      { name: "metrics-data", reason: "protected" },
      { name: "ui-quality/ledger", reason: "protected" },
      { name: "circuit-breaker-state", reason: "protected" },
      { name: "feat/current", reason: "current" },
      { name: "feat/in-wt", reason: "checked-out-in-worktree" },
    ]);
  });

  it("uses -d for merged branches, -D for [gone] squash-merged branches, and retains active ones", () => {
    const plan = planLocalBranchCleanup({
      branches: [
        { name: "fix/ancestor-merged", upstreamGone: false },
        { name: "feat/squash-gone", upstreamGone: true },
        { name: "feat/both", upstreamGone: true },
        { name: "feat/active", upstreamGone: false },
      ],
      currentBranch: "main",
      worktreeBranches: new Set(["main"]),
      mergedBranches: new Set(["fix/ancestor-merged", "feat/both"]),
    });

    expect(plan.toDelete).toEqual([
      { name: "fix/ancestor-merged", deleteFlag: "-d", reason: "merged" },
      { name: "feat/squash-gone", deleteFlag: "-D", reason: "upstream-gone" },
      { name: "feat/both", deleteFlag: "-d", reason: "merged" },
    ]);
    expect(plan.retained).toEqual([{ name: "feat/active", reason: "active-or-unmerged" }]);
  });
});

describe("formatLocalCleanupSummary", () => {
  it("reports dry-run vs apply mode clearly", () => {
    const plan = {
      toDelete: [{ name: "feat/old", deleteFlag: "-D", reason: "upstream-gone" }],
      retained: [{ name: "main", reason: "protected" }],
    };
    expect(formatLocalCleanupSummary(plan, false)).toContain("DRY RUN");
    expect(formatLocalCleanupSummary(plan, false)).toContain("Would delete");
    expect(formatLocalCleanupSummary(plan, true)).toContain("APPLY");
    expect(formatLocalCleanupSummary(plan, true)).toContain("Deleting");
  });
});
