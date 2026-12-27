/**
 * Where main lives, recorded by the parent before the agent runs, and what it
 * points at now. Every call to the remote runs in an empty repository with the
 * global and system settings as they were before the agent ran, so no local ref
 * or repository setting is consulted. Only the objects land in the worktree's
 * store.
 */

import { commonObjectsDir, neutralEnv, withNeutralRepo, type GitSettings } from "./neutral-git.js";
import { runGit } from "./run-git.js";
import { PUSH_AUTH_NAMES } from "./worktree-guard.js";

export interface TrustedUpstream {
  /** `origin` of the source repository, read before the agent ran. */
  readonly url: string;
  /** The base branch on that remote. */
  readonly branch: string;
}

const LOOKUP_ATTEMPTS = 2;

/**
 * gc run from the empty repository would see none of the real refs and delete
 * what they reach. A commit-graph would be written into the real store.
 */
const LEAVE_THE_STORE_ALONE: GitSettings = [
  ["gc.auto", "0"],
  ["maintenance.auto", "false"],
  ["fetch.writeCommitGraph", "false"],
];

// Kept off the object so credentials in them are never serialized with it. An
// upstream without an entry gets no settings at all, which fails closed.
const settingsBefore = new WeakMap<TrustedUpstream, GitSettings>();

/** Global, system and environment settings, with their includes resolved. */
async function readSettings(repoPath: string): Promise<GitSettings> {
  const output = await runGit(["config", "--list", "--show-scope", "-z"], { cwd: repoPath });
  const fields = output.split("\0");
  return fields.flatMap((scope, index) => {
    // Fields alternate: scope, then "key\nvalue" (no newline for a bare key).
    const entry = fields[index + 1];
    if (index % 2 !== 0 || entry === undefined) return [];
    if (scope !== "system" && scope !== "global" && scope !== "command") return [];
    // Included values are already listed. Replaying the directive would read the
    // file again, as the agent left it.
    if (entry.startsWith("include.") || entry.startsWith("includeif.")) return [];
    const newline = entry.indexOf("\n");
    if (newline < 0) return [[entry, "true"] as const];
    return [[entry.slice(0, newline), entry.slice(newline + 1)] as const];
  });
}

/** `undefined` when the repository has no `origin`: nothing is then exempt. */
export async function recordUpstream(
  repoPath: string,
  branch: string
): Promise<TrustedUpstream | undefined> {
  try {
    const url = await runGit(["remote", "get-url", "origin"], { cwd: repoPath });
    const upstream = { url, branch };
    settingsBefore.set(upstream, await readSettings(repoPath));
    return upstream;
  } catch {
    return undefined;
  }
}

/** `haveSha` is a commit already in the store, so only newer ones are sent. */
async function lookUpAndFetch(
  worktreePath: string,
  upstream: TrustedUpstream,
  haveSha: string
): Promise<string | undefined> {
  const env = {
    ...neutralEnv([...(settingsBefore.get(upstream) ?? []), ...LEAVE_THE_STORE_ALONE]),
    GIT_OBJECT_DIRECTORY: await commonObjectsDir(worktreePath),
  };
  return withNeutralRepo(env, async (gitDir) => {
    const run = (args: readonly string[], credentials?: readonly string[]) =>
      runGit(["--git-dir", gitDir, ...args], { env, credentials });
    const ref = `refs/heads/${upstream.branch}`;
    const listed = await run(["ls-remote", "--", upstream.url, ref], PUSH_AUTH_NAMES);
    const tip = listed
      .split("\n")
      .find((entry) => entry.endsWith(`\t${ref}`))
      ?.split("\t")[0];
    if (tip === undefined) return undefined;
    await run(["update-ref", "refs/have/base", haveSha]);
    const fetch = [
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-write-fetch-head",
      "--no-recurse-submodules",
      "--no-auto-maintenance",
      "--",
      upstream.url,
      ref,
    ];
    await run(fetch, PUSH_AUTH_NAMES);
    await run(["cat-file", "-e", `${tip}^{commit}`]);
    return tip;
  });
}

/**
 * The remote tip, with its history present in `worktreePath`. `undefined` when
 * it cannot be established after a retry (offline, no such branch, fetch
 * refused), in which case the caller must exempt nothing.
 */
export async function fetchTrustedTip(
  worktreePath: string,
  upstream: TrustedUpstream,
  haveSha: string,
  attemptsLeft = LOOKUP_ATTEMPTS
): Promise<string | undefined> {
  try {
    return await lookUpAndFetch(worktreePath, upstream, haveSha);
  } catch {
    // Deliberately unlogged: the URL may carry a token. The caller's error
    // says that main could not be verified.
    if (attemptsLeft <= 1) return undefined;
    return fetchTrustedTip(worktreePath, upstream, haveSha, attemptsLeft - 1);
  }
}
