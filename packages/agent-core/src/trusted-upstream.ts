/**
 * Where main lives, recorded by the parent before the agent runs, and what it
 * points at now. No local ref or repository setting is consulted: the agent can
 * rewrite all of them.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGit } from "./run-git.js";

export interface TrustedUpstream {
  /** `origin` of the source repository, read before the agent ran. */
  readonly url: string;
  /** The base branch on that remote. */
  readonly branch: string;
}

/** `undefined` when the repository has no `origin`: nothing is then exempt. */
export async function recordUpstream(
  repoPath: string,
  branch: string
): Promise<TrustedUpstream | undefined> {
  try {
    const url = await runGit(["remote", "get-url", "origin"], { cwd: repoPath });
    return { url, branch };
  } catch {
    return undefined;
  }
}

/**
 * Asks the remote for the branch tip from a fresh empty repository, so a
 * `url.insteadOf` or `origin` set in the worktree has no say.
 */
async function lsRemoteTip(upstream: TrustedUpstream): Promise<string | undefined> {
  const neutral = await mkdtemp(join(tmpdir(), "trusted-upstream-"));
  try {
    await runGit(["init", "--bare", "--quiet", "--template=", neutral]);
    const ref = `refs/heads/${upstream.branch}`;
    const output = await runGit(["--git-dir", neutral, "ls-remote", "--", upstream.url, ref]);
    const line = output.split("\n").find((entry) => entry.endsWith(`\t${ref}`));
    return line?.split("\t")[0];
  } finally {
    await rm(neutral, { recursive: true, force: true });
  }
}

/**
 * The remote tip, with its history present in `worktreePath`. `undefined` when
 * it cannot be established (offline, no such branch, fetch refused), in which
 * case the caller must exempt nothing. The object id comes from the isolated
 * lookup, so whatever the fetch is redirected to cannot change its content.
 */
export async function fetchTrustedTip(
  worktreePath: string,
  upstream: TrustedUpstream
): Promise<string | undefined> {
  try {
    const tip = await lsRemoteTip(upstream);
    if (tip === undefined) return undefined;
    await runGit(
      [
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-write-fetch-head",
        "--no-recurse-submodules",
        "--",
        upstream.url,
        `refs/heads/${upstream.branch}`,
      ],
      { cwd: worktreePath }
    );
    await runGit(["--no-replace-objects", "cat-file", "-e", `${tip}^{commit}`], {
      cwd: worktreePath,
    });
    return tip;
  } catch {
    // Deliberate: the URL may carry a token, and "no exemption" is the safe answer.
    return undefined;
  }
}
