/**
 * Protected-file check on what a session committed, not on its tool calls, so
 * it holds for every adapter. Runs in the parent process before anything is
 * published. The edit-time hooks stay as early mistake guards.
 */

import { runGit } from "./run-git.js";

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
  /** Every path any commit since the base touched, plus the final diff. */
  readonly touched: readonly string[];
  /** Paths that differ between the base and the final commit. */
  readonly net: readonly string[];
  /** The subset of `touched` that already existed at the base. */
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

  constructor(readonly violations: readonly ProtectedViolation[]) {
    const list = violations.map(({ file, rule }) => `${file} (rule: ${rule})`).join(", ");
    super(`Blocked: the session changed protected files: ${list}`);
  }
}

const COMMIT_ID = /^[0-9a-f]{40,64}$/;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

/** Runs a NUL-separated (`-z`) git listing and returns its paths. */
async function listPaths(
  worktreePath: string,
  args: readonly string[]
): Promise<readonly string[]> {
  // Replace refs are agent-writable and would let history be read differently.
  const output = await runGit(["--no-replace-objects", "--literal-pathspecs", ...args], {
    cwd: worktreePath,
    maxBuffer: GIT_MAX_BUFFER,
  });
  return output
    .split("\0")
    .map((path) => path.replace(/^\n+/, ""))
    .filter((path) => path !== "");
}

async function readChanges(
  worktreePath: string,
  baseSha: string,
  tip: string
): Promise<Pick<SessionChanges, "touched" | "net">> {
  const range = `${baseSha}..${tip}`;
  // `--no-renames` so a renamed migration still shows its old path.
  const flags = ["--name-only", "--no-renames", "-z"];
  const net = await listPaths(worktreePath, ["diff", ...flags, range, "--"]);
  // A plain `log` lists nothing for a merge commit; `c` lists what the merge
  // itself changed, i.e. paths differing from every parent.
  const history = await listPaths(worktreePath, [
    "log",
    "--format=",
    "--diff-merges=c",
    ...flags,
    range,
    "--",
  ]);
  return { net, touched: [...history, ...net] };
}

/**
 * Throws `ProtectedFilesError` if the commits since `baseSha` change a
 * protected file. Checks the branch that gets pushed and the checked-out HEAD:
 * the agent chooses what is checked out, so the two can differ.
 *
 * `baseSha` is the commit recorded when the worktree was created, held in the
 * parent: a ref such as `main` can be moved by the agent.
 */
export async function assertNoProtectedChanges(
  worktreePath: string,
  branchName: string,
  baseSha: string
): Promise<void> {
  if (!COMMIT_ID.test(baseSha)) {
    throw new Error(`Invalid baseSha: "${baseSha}" — must be a full commit id`);
  }

  const perTip = [
    await readChanges(worktreePath, baseSha, `refs/heads/${branchName}`),
    await readChanges(worktreePath, baseSha, "HEAD"),
  ];
  const touched = [...new Set(perTip.flatMap((changes) => changes.touched))];
  if (touched.length === 0) return;

  const existingAtBase = new Set(
    await listPaths(worktreePath, ["ls-tree", "-r", "--name-only", "-z", baseSha, "--", ...touched])
  );
  const found = perTip.flatMap((changes) =>
    findProtectedViolations({ ...changes, existingAtBase })
  );
  const unique = [...new Map(found.map((v) => [`${v.rule}:${v.file}`, v])).values()];
  if (unique.length > 0) throw new ProtectedFilesError(unique);
}
