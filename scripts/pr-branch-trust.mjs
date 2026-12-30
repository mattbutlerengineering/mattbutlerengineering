#!/usr/bin/env node

/**
 * pr-branch-trust.mjs: may an agent check out this pull request's branch? (#15032)
 *
 * Checking a branch out can run its code. Only writers can push to a branch of
 * this repository, so those are cleared. A fork is cleared only when a writer
 * owns it, never by an approval label: whoever owns the fork can push again after the
 * owner read it. Anything unreadable is held.
 *
 * Kept apart from issue-author-trust.mjs, whose workflow token has no
 * pull-request scope and needs none.
 *
 * Usage:
 *   node scripts/pr-branch-trust.mjs check <N>   # exit 0 safe to check out, 1 held
 */

import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { TRUSTED_ASSOCIATIONS } from "./issue-author-trust.mjs";

const runGh = (args) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

/** @returns {{ cleared: boolean, reason: string }} */
export function checkPr(number, gh = runGh) {
  try {
    const pr = JSON.parse(gh(["api", `repos/{owner}/{repo}/pulls/${number}`]));
    const base = pr.base?.repo?.full_name;
    if (base && pr.head?.repo?.full_name === base) {
      return { cleared: true, reason: "branch of this repository" };
    }
    const forkOwner = pr.head?.repo?.owner?.login;
    const ownFork = Boolean(forkOwner) && forkOwner === pr.user?.login;
    if (ownFork && TRUSTED_ASSOCIATIONS.includes(pr.author_association)) {
      return { cleared: true, reason: "trusted author's own fork" };
    }
    return { cleared: false, reason: "fork that its owner, not a writer here, can push to" };
  } catch (error) {
    return { cleared: false, reason: `lookup failed: ${error.message.split("\n")[0]}` };
  }
}

// realpath: a symlinked path that missed this test would exit 0 unchecked.
function isEntryPoint(path) {
  return (
    Boolean(path) && existsSync(path) && import.meta.url === pathToFileURL(realpathSync(path)).href
  );
}

if (isEntryPoint(process.argv[1])) {
  const [command, arg] = process.argv.slice(2);
  if (command === "check" && /^[1-9]\d*$/.test(arg ?? "")) {
    const { cleared, reason } = checkPr(Number(arg));
    process.stdout.write(`#${arg} ${cleared ? "cleared" : "held"}: ${reason}\n`);
    process.exitCode = cleared ? 0 : 1;
  } else {
    process.stderr.write("Usage: node scripts/pr-branch-trust.mjs check <N>\n");
    process.exitCode = 1;
  }
}
