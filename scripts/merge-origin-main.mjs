#!/usr/bin/env node
/**
 * Merge origin/main into the checked-out PR branch before E2E runs (#13166).
 *
 * `ci.yml` tests `refs/pull/N/merge`, whereas `e2e.yml` runs by
 * `workflow_dispatch --ref <head_branch>`. Merging `origin/main` here ensures
 * E2E validates the same combined tree as CI and fails fast on conflicts.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function runGit(cwd, args) {
  return spawnSync("git", args, { cwd, encoding: "utf8" });
}

function fail(logger, message) {
  const line = message.startsWith("::error::") ? message : `::error::${message}`;
  logger.error(line);
  throw new Error(line);
}

export function mergeOriginMain({
  cwd = process.cwd(),
  remote = "origin",
  branch = "main",
  logger = console,
} = {}) {
  const targetRef = `${remote}/${branch}`;
  const shallow = runGit(cwd, ["rev-parse", "--is-shallow-repository"]);
  if (shallow.status === 0 && shallow.stdout.trim() === "true") {
    const unshallow = runGit(cwd, ["fetch", "--no-tags", "--unshallow", remote]);
    if (unshallow.status !== 0) {
      fail(logger, `Failed to unshallow ${remote}: ${unshallow.stderr.trim()}`);
    }
  }

  const fetched = runGit(cwd, [
    "fetch",
    "--no-tags",
    remote,
    `${branch}:refs/remotes/${targetRef}`,
  ]);
  if (fetched.status !== 0) {
    fail(logger, `Failed to fetch ${targetRef}: ${fetched.stderr.trim()}`);
  }

  if (runGit(cwd, ["merge-base", "--is-ancestor", targetRef, "HEAD"]).status === 0) {
    logger.log(`HEAD already contains ${targetRef}; no merge needed.`);
    return { merged: false, status: "up-to-date" };
  }

  // The E2E checkouts are blobless. Reading this diff downloads main's changed files in one go;
  // left to the merge, git 2.56 also asks the remote for files it has just combined (#15088).
  const downloaded = runGit(cwd, ["diff", "--shortstat", `HEAD...${targetRef}`]);
  if (downloaded.status !== 0) {
    fail(logger, `Failed to download ${targetRef}'s changes: ${downloaded.stderr.trim()}`);
  }

  const merged = runGit(cwd, [
    "-c",
    "user.name=github-actions[bot]",
    "-c",
    "user.email=github-actions[bot]@users.noreply.github.com",
    "merge",
    "--no-edit",
    targetRef,
  ]);
  if (merged.status !== 0) {
    const conflicts = runGit(cwd, ["diff", "--name-only", "--diff-filter=U"])
      .stdout.split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    runGit(cwd, ["merge", "--abort"]);
    const detail =
      conflicts.length > 0
        ? `conflicted files: ${conflicts.join(", ")}`
        : merged.stderr.trim() || merged.stdout.trim() || "unknown merge failure";
    fail(logger, `Failed to merge ${targetRef} into HEAD (${detail})`);
  }

  const sha = runGit(cwd, ["rev-parse", "HEAD"]).stdout.trim();
  logger.log(`Merged ${targetRef} into HEAD (${sha}).`);
  return { merged: true, status: "merged" };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    mergeOriginMain();
  } catch {
    process.exit(1);
  }
}
