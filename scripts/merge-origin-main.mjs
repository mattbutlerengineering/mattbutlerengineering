#!/usr/bin/env node

/**
 * merge-origin-main.mjs — ephemerally merges `origin/<base>` into HEAD so
 * workflow_dispatch E2E runs test the same combined tree as pull_request CI
 * (ADR-074, #13166).
 *
 * Exits 0 if HEAD already contains `origin/<base>` or the merge succeeds cleanly.
 * On conflict, aborts the merge, logs conflicting files as a GitHub error
 * annotation, and exits 1 so the suite fails fast before install/build.
 *
 * Usage:
 *   node scripts/merge-origin-main.mjs [--base main]
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const BOT_NAME = "github-actions[bot]";
const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";

function defaultExec(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function isShallowRepo(cwd, exec) {
  try {
    return exec("git", ["rev-parse", "--is-shallow-repository"], cwd).trim() === "true";
  } catch (err) {
    process.stderr.write(
      `isShallowRepo check failed: ${err instanceof Error ? err.message : String(err)}\n`
    );
    return false;
  }
}

function canResolveMergeBase(cwd, exec, log) {
  try {
    exec("git", ["merge-base", "FETCH_HEAD", "HEAD"], cwd);
    return true;
  } catch (err) {
    const reason = err instanceof Error ? err.message.split("\n")[0] : String(err);
    log(`merge-base unavailable on shallow clone (${reason}).`);
    return false;
  }
}

/**
 * Fetch `origin/<baseBranch>` and merge it into HEAD without pushing.
 * @param {{
 *   cwd?: string,
 *   baseBranch?: string,
 *   exec?: (cmd: string, args: string[], cwd: string) => string,
 *   log?: (msg: string) => void,
 *   logError?: (msg: string) => void,
 * }} [options]
 * @returns {{ status: "already-up-to-date" | "merged" | "conflict", files: string[] }}
 */
export function mergeOriginMain({
  cwd = process.cwd(),
  baseBranch = "main",
  exec = defaultExec,
  log = (msg) => process.stdout.write(`${msg}\n`),
  logError = (msg) => process.stderr.write(`${msg}\n`),
} = {}) {
  exec("git", ["fetch", "--no-tags", "origin", baseBranch], cwd);

  if (isShallowRepo(cwd, exec) && !canResolveMergeBase(cwd, exec, log)) {
    log(`Shallow clone cannot resolve merge-base with origin/${baseBranch}; unshallowing...`);
    exec("git", ["fetch", "--no-tags", "--unshallow", "origin", baseBranch], cwd);
  }

  try {
    exec("git", ["merge-base", "--is-ancestor", "FETCH_HEAD", "HEAD"], cwd);
    log(`HEAD already includes origin/${baseBranch}; nothing to merge.`);
    return { status: "already-up-to-date", files: [] };
  } catch (err) {
    // Non-zero exit means origin/<baseBranch> has commits not yet in HEAD.
    log(
      `origin/${baseBranch} is ahead of HEAD (${err instanceof Error ? err.message.split("\n")[0] : "diverged"}); merging...`
    );
  }

  try {
    exec(
      "git",
      [
        "-c",
        `user.name=${BOT_NAME}`,
        "-c",
        `user.email=${BOT_EMAIL}`,
        "merge",
        "--no-edit",
        "--no-stat",
        "FETCH_HEAD",
      ],
      cwd
    );
    const mergedSha = exec("git", ["rev-parse", "HEAD"], cwd).trim();
    log(`Merged origin/${baseBranch} into HEAD (ephemeral commit ${mergedSha}).`);
    return { status: "merged", files: [] };
  } catch (mergeErr) {
    let files = [];
    try {
      files = exec("git", ["diff", "--name-only", "--diff-filter=U"], cwd)
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    } catch (diffErr) {
      logError(
        `Could not list conflicting files: ${diffErr instanceof Error ? diffErr.message : String(diffErr)}`
      );
    }
    try {
      exec("git", ["merge", "--abort"], cwd);
    } catch (abortErr) {
      logError(
        `Could not abort merge: ${abortErr instanceof Error ? abortErr.message : String(abortErr)}`
      );
    }
    const detail = files.length > 0 ? `: ${files.join(", ")}` : "";
    const reason = mergeErr instanceof Error ? mergeErr.message.split("\n")[0] : String(mergeErr);
    logError(
      `::error::PR head conflicts with origin/${baseBranch}${detail} (${reason}). Rebase or merge ${baseBranch} before re-running E2E.`
    );
    return { status: "conflict", files };
  }
}

function readFlag(args, name, fallback) {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const baseBranch = readFlag(process.argv.slice(2), "--base", "main");
  const result = mergeOriginMain({ baseBranch });
  if (result.status === "conflict") {
    process.exitCode = 1;
  }
}
