/**
 * Protected-file check on what a session committed, not on its tool calls, so
 * it holds for every adapter. Runs in the parent process before anything is
 * published. The edit-time hooks stay as early mistake guards.
 */

import { compareWithMerge, splitPaths } from "./merged-tree.js";
import { runGit } from "./run-git.js";
import { fetchTrustedTip, type TrustedUpstream } from "./trusted-upstream.js";

export type ProtectedRule =
  | "existing-migration"
  | "pulumi-prod-config"
  | "env-file"
  | "claude-config"
  | "lockfile-without-manifest";

export interface ProtectedViolation {
  readonly file: string;
  readonly rule: ProtectedRule;
}

export interface SessionChanges {
  /** Every path the session's own commits touched, plus the final diff. */
  readonly touched: readonly string[];
  /** Paths that differ between what the session started from and its final commit. */
  readonly net: readonly string[];
  /** The subset of `touched` that exists at the base or on main. */
  readonly existingAtBase: ReadonlySet<string>;
}

interface PathRule {
  readonly rule: ProtectedRule;
  readonly matches: (path: string, existed: boolean) => boolean;
}

// Case-insensitive: on a case-insensitive filesystem `.ENV` is `.env`.
const MIGRATION_PATH = /(^|\/)(prisma\/migrations\/|migrations\/.*\.sql$)/i;

/** The templates the `.claude/settings.json` edit hook also lets through. */
const ENV_TEMPLATES = [".env.example", ".env.sample", ".env.template"];

/** `.env`, `.env.<anything>` or `<anything>.env`, by file name, bar templates. */
function isEnvFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (ENV_TEMPLATES.some((template) => name.endsWith(template))) return false;
  return name.startsWith(".env.") || name.endsWith(".env");
}

const PATH_RULES: readonly PathRule[] = [
  { rule: "existing-migration", matches: (p, existed) => existed && MIGRATION_PATH.test(p) },
  { rule: "pulumi-prod-config", matches: (p) => /(^|\/)pulumi\.prod\.yaml$/i.test(p) },
  { rule: "env-file", matches: (p) => isEnvFile(p) },
  { rule: "claude-config", matches: (p) => /(^|\/)\.claude(\/|$)/i.test(p) },
];

const LOCKFILE = /(^|\/)pnpm-lock\.yaml$/i;
const MANIFEST = /(^|\/)package\.json$/i;

export function findProtectedViolations(changes: SessionChanges): readonly ProtectedViolation[] {
  const byPath = changes.touched.flatMap((file) =>
    PATH_RULES.filter(({ matches }) => matches(file, changes.existingAtBase.has(file))).map(
      ({ rule }) => ({ file, rule })
    )
  );
  if (changes.net.some((path) => MANIFEST.test(path))) return byPath;

  const lockfiles = changes.net
    .filter((path) => LOCKFILE.test(path))
    .map((file) => ({ file, rule: "lockfile-without-manifest" as const }));
  return [...byPath, ...lockfiles];
}

export class ProtectedFilesError extends Error {
  override readonly name = "ProtectedFilesError";

  constructor(
    readonly violations: readonly ProtectedViolation[],
    note = ""
  ) {
    const list = violations.map(({ file, rule }) => `${file} (rule: ${rule})`).join(", ");
    super(`Blocked: the session changed protected files: ${list}${note}`);
  }
}

const COMMIT_ID = /^[0-9a-f]{40,64}$/;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const UNVERIFIED_NOTE = " (main could not be verified, so everything since the base was checked)";

/**
 * Replace refs, grafts and the commit-graph are files the agent can write, and
 * each can make its own commit look like part of main's history. `diff.relative`
 * (with `core.worktree`) would narrow every listing to a subdirectory.
 */
const HARDENING = [
  "--no-replace-objects",
  "--literal-pathspecs",
  "-c",
  "core.commitGraph=false",
  "-c",
  "diff.relative=false",
  "-c",
  "diff.ignoreSubmodules=none",
];

async function readGit(worktreePath: string, args: readonly string[]): Promise<string> {
  return runGit([...HARDENING, ...args], {
    cwd: worktreePath,
    maxBuffer: GIT_MAX_BUFFER,
    env: { GIT_GRAFT_FILE: "/dev/null" },
  });
}

/** Runs a NUL-separated (`-z`) git listing and returns its paths. */
async function listPaths(
  worktreePath: string,
  args: readonly string[]
): Promise<readonly string[]> {
  return splitPaths(await readGit(worktreePath, args));
}

/**
 * The commits the session's final tree is compared with: the base, or the point
 * of main it has since taken in. Both, when neither contains the other.
 */
async function startingPoints(
  worktreePath: string,
  baseSha: string,
  trustedTip: string | undefined,
  tip: string
): Promise<readonly string[]> {
  if (trustedTip === undefined) return [baseSha];
  try {
    const mergeBases = await readGit(worktreePath, ["merge-base", "--all", trustedTip, tip]);
    const newest = await readGit(worktreePath, [
      "merge-base",
      "--independent",
      baseSha,
      ...mergeBases.split("\n"),
    ]);
    return newest.split("\n");
  } catch {
    // Unrelated or truncated history: judge against the base alone.
    return [baseSha];
  }
}

interface TipChanges {
  readonly touched: readonly string[];
  /** One list per thing the tip is compared with; rules run on each. */
  readonly nets: readonly (readonly string[])[];
  /** Paths that count as existing even though no compared tree has them. */
  readonly editedUnverified: readonly string[];
  readonly startedFrom: readonly string[];
}

async function readChanges(
  worktreePath: string,
  baseSha: string,
  trustedTip: string | undefined,
  tip: string
): Promise<TipChanges> {
  // `--no-renames` so a renamed migration still shows its old path.
  const flags = ["--name-only", "--no-renames", "-z"];
  const startedFrom = await startingPoints(worktreePath, baseSha, trustedTip, tip);
  // A diverged base and a newer main are one starting point: their merge. Only
  // paths it could not settle are compared with each side, and the sides are
  // never pooled, so one side's `package.json` cannot excuse a lockfile.
  const [first, second, ...rest] = startedFrom;
  const merge =
    first !== undefined && second !== undefined && rest.length === 0
      ? await compareWithMerge(worktreePath, first, second, tip, GIT_MAX_BUFFER)
      : undefined;
  const sides = await Promise.all(
    startedFrom.map((start) => listPaths(worktreePath, ["diff", ...flags, start, tip, "--"]))
  );
  const nets =
    merge === undefined
      ? sides
      : sides.map((paths) => {
          const unsettled = paths.filter((path) => merge.conflicted.has(path));
          // The merged tree cannot say whether a manifest change goes with a
          // conflicted lockfile, so that side's own full list answers it.
          const manifests = unsettled.some((path) => LOCKFILE.test(path))
            ? paths.filter((path) => MANIFEST.test(path))
            : [];
          const settled = merge.changed.filter((path) => !merge.conflicted.has(path));
          return [...settled, ...unsettled, ...manifests];
        });
  // A plain `log` lists nothing for a merge commit; `c` lists what the merge
  // itself changed, i.e. paths differing from every parent. `--root` overrides
  // `log.showRoot=false`, which would hide an orphan branch's first commit.
  const log = ["log", "--format=", "--root", "--no-show-signature", "--diff-merges=c", ...flags];
  // Commits already on main are not the session's.
  const onMain = trustedTip === undefined ? [] : [`^${trustedTip}`];
  const range = [tip, `^${baseSha}`, ...onMain, "--"];
  const history = await listPaths(worktreePath, [...log, ...range]);
  // Without main to compare with, a migration that arrived by merge or
  // fast-forward looks new, so any later edit of one counts as existing.
  const editedUnverified =
    trustedTip === undefined
      ? await listPaths(worktreePath, [...log, "--diff-filter=MD", ...range])
      : [];
  return { nets, touched: [...history, ...nets.flat()], editedUnverified, startedFrom };
}

/**
 * Throws `ProtectedFilesError` if the session's commits since `baseSha` change a
 * protected file. Checks the branch that gets pushed and the checked-out HEAD:
 * the agent chooses what is checked out, so the two can differ.
 *
 * `baseSha` and `upstream` are recorded in the parent when the worktree is
 * created: a ref such as `main` can be moved by the agent. Content already on
 * the upstream branch, asked of the remote now, is not the session's. If that
 * cannot be established, everything since the base is judged.
 */
export async function assertNoProtectedChanges(
  worktreePath: string,
  branchName: string,
  baseSha: string,
  upstream?: TrustedUpstream
): Promise<void> {
  if (!COMMIT_ID.test(baseSha)) {
    throw new Error(`Invalid baseSha: "${baseSha}" — must be a full commit id`);
  }

  const trustedTip = upstream && (await fetchTrustedTip(worktreePath, upstream, baseSha));
  const perTip = [
    await readChanges(worktreePath, baseSha, trustedTip, `refs/heads/${branchName}`),
    await readChanges(worktreePath, baseSha, trustedTip, "HEAD"),
  ];
  const touched = [...new Set(perTip.flatMap((changes) => changes.touched))];
  if (touched.length === 0) return;

  const trees = new Set([
    baseSha,
    ...(trustedTip === undefined ? [] : [trustedTip]),
    ...perTip.flatMap((changes) => changes.startedFrom),
  ]);
  const listed = await Promise.all(
    [...trees].map((tree) =>
      listPaths(worktreePath, ["ls-tree", "-r", "--name-only", "-z", tree, "--", ...touched])
    )
  );
  const existingAtBase = new Set([
    ...listed.flat(),
    ...perTip.flatMap((changes) => changes.editedUnverified),
  ]);
  const found = perTip.flatMap(({ touched: paths, nets }) =>
    nets.flatMap((net) => findProtectedViolations({ touched: paths, net, existingAtBase }))
  );
  const unique = [...new Map(found.map((v) => [`${v.rule}:${v.file}`, v])).values()];
  if (unique.length === 0) return;
  throw new ProtectedFilesError(unique, trustedTip === undefined ? UNVERIFIED_NOTE : "");
}
