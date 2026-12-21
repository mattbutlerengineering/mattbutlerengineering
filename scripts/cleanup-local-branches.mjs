#!/usr/bin/env node

/**
 * Safe local branch cleanup CLI.
 *
 * Deletes local branches that are either merged into HEAD (`-d`) or whose
 * remote tracking branch is `[gone]` (`-D`, covering squash-merged branches
 * whose remote branch was deleted on merge). Protected branches, the current
 * branch, and branches checked out in any linked worktree are never touched.
 *
 * Dry-run by default; pass `--apply` to delete.
 *
 * Usage:
 *   node scripts/cleanup-local-branches.mjs           # dry run (default)
 *   node scripts/cleanup-local-branches.mjs --apply   # delete eligible branches
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PROTECTED_BRANCHES = new Set([
  "main",
  "production",
  "metrics-data",
  "ui-quality/ledger",
  "circuit-breaker-state",
  "changeset-release/main",
]);
const PROTECTED_PATTERNS = [/^release\//];

/** Pure: true if `name` is a protected local branch that must never be deleted. */
export function isProtectedLocalBranch(name) {
  if (PROTECTED_BRANCHES.has(name)) return true;
  return PROTECTED_PATTERNS.some((pattern) => pattern.test(name));
}

/** Pure: extracts local branch names checked out in any worktree from `git worktree list --porcelain`. */
export function parseWorktreeBranches(porcelainOutput) {
  const branches = new Set();
  for (const line of String(porcelainOutput ?? "").split("\n")) {
    const match = /^branch refs\/heads\/(.+)$/.exec(line.trim());
    if (match) branches.add(match[1]);
  }
  return branches;
}

/** Pure: parses `git for-each-ref --format=%(refname:short)%09%(upstream:track) refs/heads`. */
export function parseLocalBranches(forEachRefOutput) {
  return String(forEachRefOutput ?? "")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const [name, track = ""] = line.split("\t");
      return { name: name.trim(), upstreamGone: track.includes("[gone]") };
    });
}

/**
 * Pure: decides which local branches are safe to delete and with which flag.
 * Uses `-d` for branches merged by ancestry, `-D` for `[gone]` squash-merged
 * branches, and retains protected, current, worktree-checked-out, and active
 * branches.
 */
export function planLocalBranchCleanup({
  branches,
  currentBranch,
  worktreeBranches,
  mergedBranches,
}) {
  const toDelete = [];
  const retained = [];

  for (const branch of branches) {
    if (isProtectedLocalBranch(branch.name)) {
      retained.push({ name: branch.name, reason: "protected" });
      continue;
    }
    if (branch.name === currentBranch) {
      retained.push({ name: branch.name, reason: "current" });
      continue;
    }
    if (worktreeBranches.has(branch.name)) {
      retained.push({ name: branch.name, reason: "checked-out-in-worktree" });
      continue;
    }
    if (mergedBranches.has(branch.name)) {
      toDelete.push({ name: branch.name, deleteFlag: "-d", reason: "merged" });
      continue;
    }
    if (branch.upstreamGone) {
      toDelete.push({ name: branch.name, deleteFlag: "-D", reason: "upstream-gone" });
      continue;
    }
    retained.push({ name: branch.name, reason: "active-or-unmerged" });
  }

  return { toDelete, retained };
}

/** Pure: formats a human-readable summary for stdout. */
export function formatLocalCleanupSummary(plan, apply) {
  const lines = [
    "=== Local Branch Cleanup ===",
    `Mode: ${apply ? "APPLY" : "DRY RUN"}`,
    `Eligible for deletion: ${plan.toDelete.length}`,
    `Retained: ${plan.retained.length}`,
  ];
  for (const item of plan.toDelete) {
    lines.push(
      `${apply ? "Deleting" : "Would delete"}: ${item.name} (${item.deleteFlag}, ${item.reason})`
    );
  }
  return `${lines.join("\n")}\n`;
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" });
}

function main() {
  const apply = process.argv.includes("--apply");
  const currentBranch = git(["branch", "--show-current"]).trim();
  const worktreeBranches = parseWorktreeBranches(git(["worktree", "list", "--porcelain"]));
  const branches = parseLocalBranches(
    git(["for-each-ref", "--format=%(refname:short)\t%(upstream:track)", "refs/heads"])
  );
  const mergedBranches = new Set(
    git(["branch", "--merged", "HEAD", "--format=%(refname:short)"])
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
  );

  const plan = planLocalBranchCleanup({
    branches,
    currentBranch,
    worktreeBranches,
    mergedBranches,
  });

  process.stdout.write(formatLocalCleanupSummary(plan, apply));

  if (apply) {
    for (const item of plan.toDelete) {
      try {
        git(["branch", item.deleteFlag, item.name]);
      } catch (err) {
        process.stderr.write(`Failed to delete ${item.name}: ${err.message}\n`);
      }
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
