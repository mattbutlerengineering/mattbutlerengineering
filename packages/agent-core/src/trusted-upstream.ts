/**
 * Where main lives, recorded by the parent before the agent runs, and what it
 * points at now. No local ref is consulted. The tip's id is asked from an empty
 * repository using the global and system settings as they were before the agent
 * ran. The objects are then fetched in the worktree, where repository settings
 * still apply apart from the ones overridden below; the id pins their content.
 */

import { neutralEnv, withNeutralRepo, type GitSettings } from "./neutral-git.js";
import { runGit } from "./run-git.js";

export interface TrustedUpstream {
  /** `origin` of the source repository, read before the agent ran. */
  readonly url: string;
  /** The base branch on that remote. */
  readonly branch: string;
}

const LOOKUP_ATTEMPTS = 2;
/** `credential.helper` or `credential.<url>.helper`. */
function isCredentialHelper(key: string): boolean {
  const name = key.toLowerCase();
  return name.startsWith("credential.") && name.endsWith(".helper");
}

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

/**
 * Settings for the fetch, which runs where the agent wrote the repository
 * config: each one here replaces a command that config could name.
 */
function fetchSettings(before: GitSettings): GitSettings {
  // The last value wins in git. Keys compare lowercased.
  const values = new Map(before.map(([key, value]) => [key.toLowerCase(), value]));
  const last = (name: string) => values.get(name);
  const sshCommand: GitSettings =
    process.env["GIT_SSH"] === undefined
      ? [["core.sshCommand", last("core.sshcommand") ?? "ssh"]]
      : [];
  return [
    ...before,
    ...sshCommand,
    ["core.hooksPath", "/dev/null"],
    ["core.askPass", last("core.askpass") ?? ""],
    ["protocol.ext.allow", "never"],
    ["gc.auto", "0"],
    ["maintenance.auto", "false"],
    // An empty helper clears the list, then the earlier ones are put back.
    ["credential.helper", ""],
    ...before.filter(([key]) => isCredentialHelper(key)),
  ];
}

async function lsRemoteTip(
  upstream: TrustedUpstream,
  settings: GitSettings
): Promise<string | undefined> {
  const env = neutralEnv(settings);
  return withNeutralRepo(env, async (gitDir) => {
    const ref = `refs/heads/${upstream.branch}`;
    const args = ["--git-dir", gitDir, "ls-remote", "--", upstream.url, ref];
    const output = await runGit(args, { env });
    const line = output.split("\n").find((entry) => entry.endsWith(`\t${ref}`));
    return line?.split("\t")[0];
  });
}

async function lookUpAndFetch(
  worktreePath: string,
  upstream: TrustedUpstream
): Promise<string | undefined> {
  const before = settingsBefore.get(upstream) ?? [];
  const tip = await lsRemoteTip(upstream, before);
  if (tip === undefined) return undefined;
  await runGit(
    [
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-write-fetch-head",
      "--no-recurse-submodules",
      "--upload-pack=git-upload-pack",
      "--",
      upstream.url,
      `refs/heads/${upstream.branch}`,
    ],
    { cwd: worktreePath, env: neutralEnv(fetchSettings(before)) }
  );
  await runGit(["--no-replace-objects", "cat-file", "-e", `${tip}^{commit}`], {
    cwd: worktreePath,
  });
  return tip;
}

/**
 * The remote tip, with its history present in `worktreePath`. `undefined` when
 * it cannot be established after a retry (offline, no such branch, fetch
 * refused), in which case the caller must exempt nothing.
 */
export async function fetchTrustedTip(
  worktreePath: string,
  upstream: TrustedUpstream,
  attemptsLeft = LOOKUP_ATTEMPTS
): Promise<string | undefined> {
  try {
    return await lookUpAndFetch(worktreePath, upstream);
  } catch {
    // Deliberately unlogged: the URL may carry a token. The caller's error
    // says that main could not be verified.
    if (attemptsLeft <= 1) return undefined;
    return fetchTrustedTip(worktreePath, upstream, attemptsLeft - 1);
  }
}
