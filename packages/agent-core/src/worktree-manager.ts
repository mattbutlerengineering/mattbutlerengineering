import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import type { WorktreeInfo, WorktreeMode } from "./types.js";
import { runGit, DEFAULT_GIT_TIMEOUT_MS } from "./run-git.js";
import { assertNoProtectedChanges } from "./protected-files.js";
import {
  PUSH_AUTH_NAMES,
  assertWorktreeUntouched,
  buildStepEnv,
  forgetWorktree,
  ghStepOptions,
  holdsRefusedWorktree,
  trackWorktree,
  worktreeRefusal,
} from "./worktree-guard.js";
import { recordUpstream, type TrustedUpstream } from "./trusted-upstream.js";

const execFileAsync = promisify(execFile);

/**
 * Bound every `git` subprocess call so a hang (stuck lock, network stall on
 * clone/push) fails fast instead of blocking the session indefinitely.
 */
const GIT_TIMEOUT_MS = DEFAULT_GIT_TIMEOUT_MS;

/**
 * Bound the `gh` subprocess used to resolve repo identity so a GitHub API
 * stall fails fast instead of blocking the feedback loop indefinitely.
 */
const GH_TIMEOUT_MS = 30_000;

const WORKTREE_DIR = ".agent-worktrees";

/** Written by the worker after a successful `pnpm install --frozen-lockfile`. */
export const INSTALL_SENTINEL_FILENAME = ".worktree-installed";

// ── Input validation ─────────────────────────────────────────────────────────
// Defence-in-depth: although execFile avoids shell injection, we validate
// inputs to prevent git argument injection (e.g. branch names starting with
// `--`) and reject clearly malicious values before they reach any subprocess.

/** Safe git ref pattern: alphanumeric, `/`, `.`, `-`, `_`, no leading `-` or `.` */
const SAFE_GIT_REF = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]*$/;

/** Characters that must never appear in filesystem paths passed to subprocesses */
const UNSAFE_PATH_CHARS = /[;&|$`(){}\n\r]/;

/**
 * Validate a git ref (branch name, tag) against safe patterns.
 * Rejects refs containing shell metacharacters or starting with `-` (argument injection).
 */
export function validateGitRef(ref: string, label: string): void {
  if (!ref || !SAFE_GIT_REF.test(ref)) {
    throw new Error(
      `Invalid ${label}: "${ref}" — must match ${String(SAFE_GIT_REF)} (no leading dash, no shell metacharacters)`
    );
  }
}

/**
 * Validate a filesystem path against unsafe characters.
 * Rejects paths containing shell metacharacters.
 */
export function validatePath(path: string, label: string): void {
  if (!path || UNSAFE_PATH_CHARS.test(path)) {
    throw new Error(
      `Invalid ${label}: "${path}" — must not contain shell metacharacters (${String(UNSAFE_PATH_CHARS)})`
    );
  }
}

function generateBranchName(taskDescription: string): string {
  const slug = taskDescription
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  const suffix = randomBytes(3).toString("hex");
  return `agent/${slug}-${suffix}`;
}

async function git(args: readonly string[], cwd: string): Promise<string> {
  return runGit(args, { cwd, timeoutMs: GIT_TIMEOUT_MS });
}

/**
 * Create a full git worktree for the given task. This is the default mode and
 * suits tasks that touch many files. The worktree is placed under
 * `.agent-worktrees/` inside the repo.
 */
async function createFullWorktree(
  repoPath: string,
  baseBranch: string,
  branchName: string
): Promise<string> {
  const worktreePath = join(repoPath, WORKTREE_DIR, branchName.replace(/\//g, "-"));
  // `--` separates options from positional args, preventing branchName/baseBranch
  // from being interpreted as flags if they ever started with `-`.
  await git(["worktree", "add", "-b", branchName, "--", worktreePath, baseBranch], repoPath);
  return worktreePath;
}

/**
 * Create a lightweight clone for the given task. A shallow clone is faster for
 * small, isolated changes (1-2 files). The clone is placed under
 * `.agent-worktrees/` inside the repo and a fresh branch is checked out.
 */
async function createLightweightWorktree(
  repoPath: string,
  baseBranch: string,
  branchName: string
): Promise<string> {
  const clonePath = join(repoPath, WORKTREE_DIR, branchName.replace(/\//g, "-"));
  // Shallow clone from the local repo; --depth 1 keeps it fast and minimal.
  // `--` prevents baseBranch/repoPath from being parsed as flags.
  await runGit(["clone", "--depth", "1", "--branch", baseBranch, "--", repoPath, clonePath], {
    timeoutMs: GIT_TIMEOUT_MS,
  });
  // Create and switch to the task branch inside the clone.
  await git(["checkout", "-b", branchName, "--"], clonePath);
  return clonePath;
}

export interface CreateWorktreeOptions {
  /**
   * 'full'        – git worktree add (default; suited for multi-file changes)
   * 'lightweight' – shallow clone (faster; suited for 1-2 file changes)
   */
  readonly mode?: WorktreeMode;
}

export async function createWorktree(
  repoPath: string,
  baseBranch: string,
  taskDescription: string,
  options: CreateWorktreeOptions = {}
): Promise<WorktreeInfo> {
  validatePath(repoPath, "repoPath");
  validateGitRef(baseBranch, "baseBranch");

  const mode = options.mode ?? "full";
  const branchName = generateBranchName(taskDescription);

  const worktreePath =
    mode === "lightweight"
      ? await createLightweightWorktree(repoPath, baseBranch, branchName)
      : await createFullWorktree(repoPath, baseBranch, branchName);
  await trackWorktree(worktreePath);

  // Recorded before the agent runs: the protected-file check diffs against it.
  const baseSha = await git(["rev-parse", "HEAD"], worktreePath);

  // The source repository's origin: a lightweight clone's own origin is local.
  const upstream = await recordUpstream(repoPath, baseBranch);

  return { path: worktreePath, branchName, mode, baseSha, upstream };
}

export async function removeWorktree(
  repoPath: string,
  worktreePath: string,
  mode: WorktreeMode = "full"
): Promise<void> {
  validatePath(repoPath, "repoPath");
  validatePath(worktreePath, "worktreePath");

  // `git worktree remove` refused a repository's own main working tree; `rm`
  // does not, so the refusal is stated here rather than left to git.
  if (resolve(worktreePath) === resolve(repoPath)) {
    throw new Error(`Refusing to remove "${worktreePath}": that is the repo's main working tree`);
  }

  if (worktreeRefusal(worktreePath)) {
    return;
  }

  forgetWorktree(worktreePath);
  if (!existsSync(worktreePath)) {
    return;
  }

  if (mode === "lightweight") {
    // Lightweight clones are standalone directories — just remove them.
    await rm(worktreePath, { recursive: true, force: true });
  } else {
    // A full worktree carries its own installed `node_modules`, so the cost of
    // removal is the recursive unlink, not the bookkeeping. Handing that to
    // `git worktree remove --force` puts it inside runGit's
    // DEFAULT_GIT_TIMEOUT_MS; the kill then leaves a half-deleted directory
    // that is still registered, so nothing retries it. `rm` carries no
    // timeout, and `prune` only drops the registration of a worktree whose
    // directory is already gone — hence this order.
    await rm(worktreePath, { recursive: true, force: true });
    await git(["worktree", "prune"], repoPath);
  }
}

export async function cleanupWorktrees(repoPath: string): Promise<void> {
  validatePath(repoPath, "repoPath");

  const worktreesDir = join(repoPath, WORKTREE_DIR);
  if (!existsSync(worktreesDir) || holdsRefusedWorktree(worktreesDir)) {
    return;
  }
  await rm(worktreesDir, { recursive: true, force: true });
  // Prune after deleting: git keeps the registration of a worktree whose
  // directory is still on disk, so pruning first drops nothing.
  await git(["worktree", "prune"], repoPath);
}

/**
 * Stage everything and commit. `noVerify` adds git's own `--no-verify` —
 * reserved for non-publishing (`createPr: false`) sessions, whose fresh
 * worktree cannot run the parent repo's commit hooks; every publishing
 * caller passes no options and keeps the hooked form.
 */
export async function commitChanges(
  worktreePath: string,
  message: string,
  options: { readonly noVerify?: boolean } = {}
): Promise<string> {
  validatePath(worktreePath, "worktreePath");

  await git(["add", "-A"], worktreePath);

  const gitStatus = await git(["status", "--porcelain"], worktreePath);
  if (!gitStatus) {
    return "";
  }

  const commitArgs = options.noVerify
    ? ["commit", "--no-verify", "-m", message]
    : ["commit", "-m", message];
  await git(commitArgs, worktreePath);
  const sha = await git(["rev-parse", "HEAD"], worktreePath);
  return sha;
}

/**
 * The only push in agent-core, so every publish path passes the protected-file
 * check here, whichever adapter made the change.
 */
export async function pushBranch(
  worktreePath: string,
  branchName: string,
  baseSha: string,
  upstream?: TrustedUpstream
): Promise<void> {
  validatePath(worktreePath, "worktreePath");
  validateGitRef(branchName, "branchName");

  await assertNoProtectedChanges(worktreePath, branchName, baseSha, upstream);
  await runGit(["push", "-u", "origin", "--", branchName], {
    cwd: worktreePath,
    timeoutMs: GIT_TIMEOUT_MS,
    credentials: PUSH_AUTH_NAMES,
  });
}

/** Whether HEAD holds commits that `origin/<branchName>` does not. */
async function isAheadOfRemote(worktreePath: string, branchName: string): Promise<boolean> {
  try {
    const range = `refs/remotes/origin/${branchName}..HEAD`;
    return (await git(["rev-list", "--count", range, "--"], worktreePath)) !== "0";
  } catch {
    // No remote-tracking ref: the branch was never pushed.
    return true;
  }
}

/**
 * Feedback-loop commit path: commit anything left in the tree, then push the
 * PR's branch. The agent may have committed its own work but cannot push (the
 * tool guard denies it), so a clean tree still pushes when HEAD is ahead of the
 * remote branch. The agent chooses what is checked out, so anything other than
 * `branchName` is refused before committing: no other branch is ever pushed.
 */
export async function commitAndPush(
  worktreePath: string,
  branchName: string,
  message: string,
  baseSha: string,
  upstream?: TrustedUpstream
): Promise<void> {
  validatePath(worktreePath, "worktreePath");
  validateGitRef(branchName, "branchName");

  const checkedOut = await git(["rev-parse", "--abbrev-ref", "HEAD"], worktreePath);
  if (checkedOut !== branchName) {
    throw new Error(
      `Refusing to commit and push: expected branch "${branchName}", found "${checkedOut}"`
    );
  }
  await commitChanges(worktreePath, message);
  if (!(await isAheadOfRemote(worktreePath, branchName))) {
    return;
  }
  await pushBranch(worktreePath, branchName, baseSha, upstream);
}

export async function hasChanges(worktreePath: string): Promise<boolean> {
  validatePath(worktreePath, "worktreePath");

  const gitStatus = await git(["status", "--porcelain"], worktreePath);
  return gitStatus.length > 0;
}

/** The GitHub `owner`/`repo` a worktree's `origin` remote points at. */
export interface RepoIdentity {
  readonly owner: string;
  readonly repo: string;
}

/**
 * Resolve the GitHub `owner`/`repo` for a worktree via `gh repo view`. The
 * feedback loop needs this to poll a PR's review threads and checks. Not
 * cached: each call re-resolves, trading one bounded subprocess for
 * correctness (a worktree's remote can be re-pointed between runs). A cache
 * can be layered on later if a hot path ever needs it.
 */
export async function resolveRepoIdentity(worktreePath: string): Promise<RepoIdentity> {
  validatePath(worktreePath, "worktreePath");

  const { stdout } = await execFileAsync("gh", ["repo", "view", "--json", "owner,name"], {
    ...(await ghStepOptions(worktreePath)),
    timeout: GH_TIMEOUT_MS,
  });
  const parsed = JSON.parse(stdout) as { owner: { login: string }; name: string };
  return { owner: parsed.owner.login, repo: parsed.name };
}

export interface VerificationResult {
  passed: boolean;
  lintOk: boolean;
  typecheckOk: boolean;
  testsOk: boolean;
  lintOutput?: string;
  typecheckOutput?: string;
  testOutput?: string;
}

/**
 * Ensure pnpm-lock.yaml is in sync with any package.json changes.
 * Skips the install entirely when the worker already installed successfully
 * (indicated by the `.worktree-installed` sentinel at the worktree root).
 * If out of sync, runs `pnpm install` and amends the commit to include the lockfile.
 */
export async function syncLockfileIfNeeded(worktreePath: string): Promise<void> {
  await assertWorktreeUntouched(worktreePath);
  if (existsSync(join(worktreePath, INSTALL_SENTINEL_FILENAME))) {
    return;
  }
  try {
    await execFileAsync("pnpm", ["install", "--frozen-lockfile"], {
      cwd: worktreePath,
      env: buildStepEnv(),
      timeout: 60_000,
    });
  } catch {
    // Lockfile out of sync — regenerate and amend the commit
    await execFileAsync("pnpm", ["install"], {
      cwd: worktreePath,
      env: buildStepEnv(),
      timeout: 60_000,
    });
    await git(["add", "pnpm-lock.yaml"], worktreePath);
    await git(["commit", "--amend", "--no-edit"], worktreePath);
  }
}

/**
 * Run lint, typecheck, and tests in a worktree to verify changes before creating a PR.
 * Uses Turborepo's `--filter=...[HEAD~1]` to only check affected packages.
 * All three must pass for verification to succeed.
 */
export async function runVerification(worktreePath: string): Promise<VerificationResult> {
  // Ensure lockfile is in sync before running checks
  await syncLockfileIfNeeded(worktreePath);
  let lintOk = false;
  let typecheckOk = false;
  let testsOk = false;
  let lintOutput: string;
  let typecheckOutput: string;
  let testOutput: string;

  try {
    const { stdout, stderr } = await execFileAsync(
      "pnpm",
      ["turbo", "lint", "--filter=...[HEAD~1]"],
      { cwd: worktreePath, env: buildStepEnv(), timeout: 120_000 }
    );
    lintOk = true;
    lintOutput = (stdout + stderr).slice(-500);
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string };
    lintOutput = ((e.stdout ?? "") + (e.stderr ?? "")).slice(-500);
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      "pnpm",
      ["turbo", "typecheck", "--filter=...[HEAD~1]"],
      { cwd: worktreePath, env: buildStepEnv(), timeout: 120_000 }
    );
    typecheckOk = true;
    typecheckOutput = (stdout + stderr).slice(-500);
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string };
    typecheckOutput = ((e.stdout ?? "") + (e.stderr ?? "")).slice(-500);
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      "pnpm",
      ["turbo", "test", "--filter=...[HEAD~1]"],
      { cwd: worktreePath, env: buildStepEnv(), timeout: 180_000 }
    );
    testsOk = true;
    testOutput = (stdout + stderr).slice(-500);
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string };
    testOutput = ((e.stdout ?? "") + (e.stderr ?? "")).slice(-500);
  }

  return {
    passed: lintOk && typecheckOk && testsOk,
    lintOk,
    typecheckOk,
    testsOk,
    lintOutput,
    typecheckOutput,
    testOutput,
  };
}
