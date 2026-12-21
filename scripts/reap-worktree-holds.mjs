/**
 * reap-worktree-holds.mjs — the reasons `reap-worktrees.mjs` keeps a worktree
 * whose branch already has a merged PR (#11409, #11411).
 *
 * A merged PR is never enough when the local branch tip is not that PR's head:
 * a later commit that was not pushed would be lost with the branch. It is also
 * not enough for two kinds of in-tree worktree:
 *
 *   - A conductor item worktree (`conductor-<batch>-<issue>`). One item can
 *     merge several PRs (blueprint first, build later), so it is held until
 *     its batch is closed (a `close` row in the batch ledger, the conductor
 *     tool's own definition) AND its issue is closed.
 *   - Any hand-created worktree with uncommitted or untracked files. "agent"
 *     worktrees are exempt: the prettier hook leaves them permanently dirty.
 *
 * Every probe fails closed: state that cannot be determined holds the tree.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// A batch name never ends in `-<digits>`, so a trailing number is always an
// item's issue number and a batch worktree never matches.
const CONDUCTOR_ITEM_LEAF = /^conductor-([a-z0-9][a-z0-9-]*)-(\d+)$/;

/**
 * Pure: `{batch, issue}` for a conductor item worktree path, else `null`.
 *
 * @param {string} worktreePath
 * @returns {{batch: string, issue: number}|null}
 */
export function parseConductorItemPath(worktreePath) {
  const match = CONDUCTOR_ITEM_LEAF.exec(path.basename(worktreePath));
  return match ? { batch: match[1], issue: Number(match[2]) } : null;
}

/**
 * Side effect: true only when the batch ledger holds a `close` row. A live
 * batch's ledger exists only in its batch worktree, so that copy wins when the
 * worktree is present; otherwise the copy merged to `origin/main` is read.
 *
 * @param {string} batch
 * @param {{worktreesRoot: string, cwd?: string, exec?: Function}} opts
 * @returns {boolean}
 */
export function isConductorBatchClosed(batch, { worktreesRoot, cwd, exec = execFileSync }) {
  const ledger = `docs/factory/batches/${batch}/ledger.jsonl`;
  const batchWorktree = path.join(worktreesRoot, `conductor-${batch}`);
  try {
    const raw = fs.existsSync(batchWorktree)
      ? fs.readFileSync(path.join(batchWorktree, ledger), "utf8")
      : exec("git", ["show", `origin/main:${ledger}`], { cwd, encoding: "utf8" });
    return raw
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line))
      .some((row) => row.kind === "close");
  } catch {
    return false;
  }
}

/**
 * Side effect: true only when GitHub reports the issue as CLOSED.
 *
 * @param {number} issue
 * @param {{cwd?: string, exec?: Function}} [opts]
 * @returns {boolean}
 */
export function isIssueClosed(issue, { cwd, exec = execFileSync } = {}) {
  try {
    const raw = exec("gh", ["issue", "view", String(issue), "--json", "state"], {
      cwd,
      encoding: "utf8",
    });
    return JSON.parse(raw).state === "CLOSED";
  } catch {
    return false;
  }
}

/**
 * Side effect: false only when `git status` runs and reports nothing.
 * `--untracked-files` is explicit so user config cannot hide new files.
 *
 * @param {string} worktreePath
 * @param {{exec?: Function}} [opts]
 * @returns {boolean}
 */
export function hasUncommittedWork(worktreePath, { exec = execFileSync } = {}) {
  try {
    const raw = exec(
      "git",
      ["--no-optional-locks", "status", "--porcelain", "--untracked-files=normal"],
      { cwd: worktreePath, encoding: "utf8" }
    );
    return raw.trim() !== "";
  } catch {
    return true;
  }
}

/**
 * Side effect: the commit the local branch points at, or `null` if unknown.
 *
 * @param {string|null} branch
 * @param {{cwd?: string, exec?: Function}} [opts]
 * @returns {string|null}
 */
export function readBranchTip(branch, { cwd, exec = execFileSync } = {}) {
  if (!branch) return null;
  try {
    const raw = exec("git", ["rev-parse", "--verify", `refs/heads/${branch}`], {
      cwd,
      encoding: "utf8",
    });
    return raw.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Pure (#11411): true only when `tipOid` is the head of a merged PR, so
 * deleting the branch loses no commit. Applies to every category.
 *
 * @param {string|null|undefined} tipOid
 * @param {string[]|undefined} mergedHeadOids
 * @returns {boolean}
 */
export function isMergedHead(tipOid, mergedHeadOids) {
  return Boolean(tipOid) && Boolean(mergedHeadOids?.includes(tipOid));
}

/**
 * Side effect: true when `tipOid` equals a merged PR head OR is an ancestor of
 * one (`git merge-base --is-ancestor`). Handles PRs that received a GitHub
 * `update-branch` merge commit before landing while still retaining any local
 * commit made after the merge. Fails closed to `false` on any git error.
 *
 * @param {string|null|undefined} tipOid
 * @param {string[]|undefined} mergedHeadOids
 * @param {{cwd?: string, exec?: Function}} [opts]
 * @returns {boolean}
 */
export function isTipInMergedHead(tipOid, mergedHeadOids, { cwd, exec = execFileSync } = {}) {
  if (!tipOid || !Array.isArray(mergedHeadOids) || mergedHeadOids.length === 0) return false;
  if (isMergedHead(tipOid, mergedHeadOids)) return true;
  for (const mergedOid of mergedHeadOids) {
    if (!mergedOid) continue;
    try {
      const out = exec("git", ["merge-base", "--is-ancestor", tipOid, mergedOid], {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (String(out ?? "").trim() === "") return true;
    } catch {
      // Not an ancestor (or object not fetched locally) — fail closed on this head.
      continue;
    }
  }
  return false;
}

/**
 * Side effect: the hold signals for one in-tree, non-agent worktree.
 *
 * @param {string} worktreePath
 * @param {{cwd?: string, exec?: Function}} [opts]
 * @returns {{isDirty: boolean, batchClosed?: boolean, issueClosed?: boolean}}
 */
export function readHoldSignals(worktreePath, { cwd, exec = execFileSync } = {}) {
  const isDirty = hasUncommittedWork(worktreePath, { exec });
  const item = parseConductorItemPath(worktreePath);
  if (!item) return { isDirty };
  const worktreesRoot = path.dirname(worktreePath);
  return {
    isDirty,
    batchClosed: isConductorBatchClosed(item.batch, { worktreesRoot, cwd, exec }),
    issueClosed: isIssueClosed(item.issue, { cwd, exec }),
  };
}

/**
 * Pure: why a hand-created worktree must be kept despite a merged PR, or
 * `null`. A signal that was never read counts as a hold.
 *
 * @param {{path: string, isDirty?: boolean, batchClosed?: boolean, issueClosed?: boolean}} worktree
 * @returns {string|null}
 */
export function findHoldReason(worktree) {
  if (parseConductorItemPath(worktree.path)) {
    if (worktree.batchClosed !== true) return "conductor-batch-open";
    if (worktree.issueClosed !== true) return "conductor-issue-open";
  }
  return worktree.isDirty === false ? null : "uncommitted-work";
}
