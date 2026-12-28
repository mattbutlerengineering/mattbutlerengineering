/**
 * Guards for the parent's own steps in a session worktree. The agent wrote what
 * is in there, so those steps get an allowlisted env, git runs without hooks,
 * and a worktree whose hooks or git config changed is refused.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { buildCliEnv, type EnvAllowlist } from "./adapters/cli-env.js";

const execFileAsync = promisify(execFile);

const NO_AUTH: EnvAllowlist = { names: [], prefixes: [] };

/** Commit identity and where git finds the owner's config. No credentials. */
const GIT_SETTINGS_ENV: readonly string[] = [
  ...["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_AUTHOR_DATE"],
  ...["GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL", "GIT_COMMITTER_DATE"],
  ...["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM", "GNUPGHOME"],
];

/** For `gh`: PR creation and feedback polling. */
const GH_AUTH_NAMES: readonly string[] = ["GH_TOKEN", "GITHUB_TOKEN", "GH_HOST", "GH_CONFIG_DIR"];

/** For `git push`, over HTTPS (through `gh` or askpass) or SSH. */
export const PUSH_AUTH_NAMES: readonly string[] = [
  ...GH_AUTH_NAMES,
  ...["SSH_AUTH_SOCK", "GIT_SSH_COMMAND", "GIT_ASKPASS"],
];

/** Env config outranks every config file, and child processes inherit it. */
const HOOKS_OFF: Readonly<Record<string, string>> = {
  GIT_CONFIG_COUNT: "2",
  GIT_CONFIG_KEY_0: "core.hooksPath",
  GIT_CONFIG_VALUE_0: "/dev/null",
  GIT_CONFIG_KEY_1: "core.fsmonitor",
  GIT_CONFIG_VALUE_1: "false",
  // A replace ref could otherwise rewrite the commit changes are compared to.
  GIT_NO_REPLACE_OBJECTS: "1",
};

/** Env for a parent `git` call. `credentials` names the only secrets it gets. */
export function buildGitEnv(credentials: readonly string[] = []): NodeJS.ProcessEnv {
  const names = [...GIT_SETTINGS_ENV, ...credentials];
  return { ...buildCliEnv(process.env, { names, prefixes: [] }), ...HOOKS_OFF };
}

/** Env for install, lint, typecheck and test: these run the agent's code. */
export function buildStepEnv(): NodeJS.ProcessEnv {
  return { ...buildCliEnv(process.env, NO_AUTH), HUSKY: "0" };
}

// ── Change detection ─────────────────────────────────────────────────────────

/** Files that hooks, or tools that load them, execute or configure. */
const HOOK_PATHSPECS: readonly string[] = [
  ".husky/**",
  ".githooks/**",
  "lint-staged.config.*",
  ".lintstagedrc*",
  "lefthook*",
  ".lefthook*",
  ".pre-commit-config.*",
  "simple-git-hooks.*",
  ".simple-git-hooks.*",
  ".pnpmfile.*",
  ".claude/settings*.json",
  ".claude/hooks/**",
  ".mcp.json",
].map((path) => `:(top,glob,icase)**/${path}`);

const PACKAGE_JSON_PATHSPEC = ":(top,glob)**/package.json";
const NOT_DEPENDENCIES = ":(exclude,glob)**/node_modules/**";

interface Baseline {
  readonly commit: string;
  readonly repository: string;
}

/** Held in the parent's memory, where the agent cannot rewrite it. */
const baselines = new Map<string, Baseline>();

async function read(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", [...args], {
    cwd,
    env: buildGitEnv(),
    timeout: 60_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  return stdout;
}

async function list(cwd: string, args: readonly string[]): Promise<string[]> {
  return (await read(cwd, args)).split("\0").filter(Boolean);
}

/**
 * What `scripts/bootstrap-worktree.mjs` writes, which agents are told to run.
 * The parent's own `core.hooksPath` override makes the value moot for it.
 */
const BOOTSTRAP_CONFIG: ReadonlySet<string> = new Set([
  "extensions.worktreeconfig\ntrue",
  "core.hookspath\n.husky/_",
]);

/** Git dir plus config, less `branch.*` (which `push -u` writes) and bootstrap's. */
async function describeRepository(worktreePath: string): Promise<string> {
  const [gitDir, config] = await Promise.all([
    read(worktreePath, ["rev-parse", "--absolute-git-dir"]),
    list(worktreePath, ["config", "--list", "-z"]),
  ]);
  const relevant = config.filter(
    (entry) => !entry.startsWith("branch.") && !BOOTSTRAP_CONFIG.has(entry)
  );
  // Order and repeats count: the last value of a key wins.
  return [gitDir, ...relevant].join("\0");
}

/** Records the untouched state of a new worktree. */
export async function trackWorktree(worktreePath: string): Promise<void> {
  if (!existsSync(worktreePath)) return;
  baselines.set(resolve(worktreePath), {
    commit: (await read(worktreePath, ["rev-parse", "HEAD"])).trim(),
    repository: await describeRepository(worktreePath),
  });
}

export function forgetWorktree(worktreePath: string): void {
  baselines.delete(resolve(worktreePath));
}

/** Paths that differ from the baseline: committed, on disk, or untracked. */
async function changedPaths(
  cwd: string,
  commit: string,
  pathspecs: readonly string[],
  untrackedArgs: readonly string[]
): Promise<string[]> {
  const diff = ["diff", "--name-only", "--no-renames", "--no-ext-diff", "-z", commit];
  const [committed, onDisk, untracked, tagged] = await Promise.all([
    list(cwd, [...diff, "HEAD", "--", ...pathspecs]),
    list(cwd, [...diff, "--", ...pathspecs]),
    list(cwd, [
      ...["ls-files", "--others", "-z", ...untrackedArgs, "--"],
      ...pathspecs,
      NOT_DEPENDENCIES,
    ]),
    list(cwd, ["ls-files", "-v", "-z", "--", ...pathspecs]),
  ]);
  // assume-unchanged (lowercase tag) and skip-worktree (`S`) hide edits from diff.
  const hidden = tagged.filter((entry) => /^[a-zS]/.test(entry)).map((entry) => entry.slice(2));
  const added = await Promise.all(
    untracked.map(async (path) => ((await isInert(join(cwd, path), path)) ? null : path))
  );
  return [...new Set([...committed, ...onDisk, ...hidden, ...added.filter((p) => p !== null)])];
}

/**
 * Untracked files that cannot act: husky's generated `_` directory (hooks are
 * off), and the empty placeholders a sandbox can leave at protected paths.
 */
async function isInert(absolutePath: string, path: string): Promise<boolean> {
  if (path.startsWith(".husky/_/")) return true;
  const stats = await lstat(absolutePath);
  return stats.isFile() && stats.size === 0;
}

/** The `package.json` fields that define hooks. Unparseable text stays as is. */
function hookFields(packageJson: string): string {
  try {
    const pkg = JSON.parse(packageJson) as Record<string, unknown> & {
      scripts?: Record<string, unknown>;
    };
    return JSON.stringify([
      pkg["husky"],
      pkg["lint-staged"],
      pkg["simple-git-hooks"],
      pkg["pre-commit"],
      pkg.scripts?.["prepare"],
    ]);
  } catch {
    return packageJson;
  }
}

async function hasChangedHookFields(cwd: string, commit: string, path: string): Promise<boolean> {
  const before = await read(cwd, ["show", `${commit}:${path}`]).catch(() => "{}");
  const committed = await read(cwd, ["show", `HEAD:${path}`]).catch(() => "{}");
  const onDisk = await readFile(join(cwd, path), "utf8").catch(() => "{}");
  const expected = hookFields(before);
  return hookFields(committed) !== expected || hookFields(onDisk) !== expected;
}

// ── Nested repositories ──────────────────────────────────────────────────────
// `git add` and `git status` run git inside a nested repository, which then
// obeys that repository's own config. So they are found without git entering.

/** The `node_modules` directories git never enters: ignored and untracked. */
async function unentered(root: string, directories: readonly string[]): Promise<Set<string>> {
  // Exit 1 means none are ignored. `-z` needs stdin, so a path git has to quote
  // matches nothing here and is walked.
  const output = await read(root, [
    ...["-c", "core.quotePath=false", "check-ignore", "--"],
    ...directories,
  ]).catch((error: { code?: unknown }) => {
    if (error.code === 1) return "";
    throw error;
  });
  const ignored = output.split("\n").filter(Boolean);
  if (ignored.length === 0) return new Set();
  const tracked = await list(root, ["ls-files", "-z", "--", ...ignored]);
  return new Set(ignored.filter((dir) => !tracked.some((path) => path.startsWith(`${dir}/`))));
}

/** The first `.git` entry below the worktree root that git could reach. */
async function findNestedGit(root: string): Promise<string | null> {
  let pending = [""];
  while (pending.length > 0) {
    const next: string[] = [];
    const dependencies: string[] = [];
    for (const directory of pending) {
      for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
        const path = directory ? `${directory}/${entry.name}` : entry.name;
        // Any case: a case-insensitive filesystem reads `.GIT` as `.git`.
        if (entry.name.toLowerCase() === ".git") {
          if (directory) return path;
        } else if (entry.isDirectory()) {
          (entry.name === "node_modules" ? dependencies : next).push(path);
        }
      }
    }
    const skipped =
      dependencies.length > 0 ? await unentered(root, dependencies) : new Set<string>();
    pending = [...next, ...dependencies.filter((path) => !skipped.has(path))];
  }
  return null;
}

/** A gitlink (mode 160000) in the index or HEAD that the baseline did not have. */
async function findNewGitlink(cwd: string, commit: string): Promise<string | null> {
  const gitlinks = async (args: readonly string[]): Promise<string[]> =>
    (await list(cwd, args))
      .filter((entry) => entry.startsWith("160000 "))
      .map((entry) => entry.slice(entry.indexOf("\t") + 1));
  const [baseline, head, index] = await Promise.all([
    gitlinks(["ls-tree", "-r", "-z", commit]),
    gitlinks(["ls-tree", "-r", "-z", "HEAD"]),
    gitlinks(["ls-files", "--stage", "-z"]),
  ]);
  const before = new Set(baseline);
  return [...head, ...index].find((path) => !before.has(path)) ?? null;
}

/** Why the repository or hook files may no longer be trusted, or `null`. */
async function findTampering(worktreePath: string, baseline: Baseline): Promise<string | null> {
  // First, because the diffs below obey this config.
  if ((await describeRepository(worktreePath)) !== baseline.repository) {
    return "its git config or git directory changed during the session";
  }

  const { commit } = baseline;
  // Before any call that looks at files, which could enter either of these.
  const nested = await findNestedGit(worktreePath);
  if (nested !== null) return `it holds a nested git repository: ${nested}`;
  const gitlink = await findNewGitlink(worktreePath, commit);
  if (gitlink !== null) return `the session added a gitlink: ${gitlink}`;

  const [hookFiles, packages] = await Promise.all([
    changedPaths(worktreePath, commit, HOOK_PATHSPECS, []),
    changedPaths(worktreePath, commit, [PACKAGE_JSON_PATHSPEC], ["--exclude-standard"]),
  ]);
  const flags = await Promise.all(
    packages.map((path) => hasChangedHookFields(worktreePath, commit, path))
  );
  const changed = [...hookFiles, ...packages.filter((_, index) => flags[index])];
  return changed.length > 0
    ? `hook files or hook configuration changed: ${changed.join(", ")}`
    : null;
}

/** Refused worktrees hold the only copy of uncommitted work, so they are kept. */
const refusals = new Map<string, string>();

export function worktreeRefusal(worktreePath: string): string | undefined {
  return refusals.get(resolve(worktreePath));
}

/** Whether any refused worktree sits inside `directory`. */
export function holdsRefusedWorktree(directory: string): boolean {
  const prefix = `${resolve(directory)}${sep}`;
  return [...refusals.keys()].some((path) => path.startsWith(prefix));
}

/**
 * Throws when a tracked worktree's repository config or hook files changed, or
 * cannot be checked. A path `createWorktree` did not make has no baseline and
 * is left alone.
 */
export async function assertWorktreeUntouched(worktreePath: string): Promise<void> {
  const baseline = baselines.get(resolve(worktreePath));
  if (!baseline) return;

  const reason = await findTampering(worktreePath, baseline).catch(
    (error: unknown) =>
      `it could not be checked: ${error instanceof Error ? error.message : String(error)}`
  );
  if (reason === null) return;

  const message = `Refusing to run parent steps in "${worktreePath}": ${reason}. The worktree is kept for inspection: read its files only and do not run git in that folder, because git could execute the refused config.`;
  refusals.set(resolve(worktreePath), message);
  throw new Error(message);
}

/** Options for a `gh` call in a worktree: it runs `git` there, with its token. */
export async function ghStepOptions(
  cwd: string
): Promise<{ readonly cwd: string; readonly env: NodeJS.ProcessEnv }> {
  await assertWorktreeUntouched(cwd);
  return { cwd, env: buildGitEnv(GH_AUTH_NAMES) };
}
