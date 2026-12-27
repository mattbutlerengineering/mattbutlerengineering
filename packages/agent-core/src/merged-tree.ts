/**
 * For a session whose base holds commits main lacks and which then took in a
 * newer main: neither commit alone is what it started from, their merge is.
 */

import { commonObjectsDir, neutralEnv, withNeutralRepo } from "./neutral-git.js";
import { GitCommandError, runGit } from "./run-git.js";

/** Splits a NUL-separated (`-z`) git listing. */
export function splitPaths(output: string): readonly string[] {
  return output
    .split("\0")
    .map((path) => path.replace(/^\n+/, ""))
    .filter((path) => path !== "");
}

export interface MergeComparison {
  /** Paths where the tip differs from the merged tree. */
  readonly changed: readonly string[];
  /** Paths the merge could not settle; the merged tree says nothing of them. */
  readonly conflicted: ReadonlySet<string>;
}

/** `merge-tree` exits 1 on a conflict and still prints the tree and the paths. */
function conflictOutput(error: unknown): string {
  if (error instanceof GitCommandError && error.exitCode === 1 && error.stdout) {
    return error.stdout;
  }
  throw error;
}

/**
 * How `tip` differs from the merge of `ours` and `theirs`, or `undefined` when
 * they cannot be merged at all. Merged in an empty repository: merge drivers in
 * the worktree's config would run commands here.
 */
export async function compareWithMerge(
  worktreePath: string,
  ours: string,
  theirs: string,
  tip: string,
  maxBuffer: number
): Promise<MergeComparison | undefined> {
  try {
    const tipSha = await runGit(["--no-replace-objects", "rev-parse", `${tip}^{commit}`], {
      cwd: worktreePath,
    });
    const env = {
      ...neutralEnv([["core.commitGraph", "false"]]),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: await commonObjectsDir(worktreePath),
      GIT_GRAFT_FILE: "/dev/null",
    };
    return await withNeutralRepo(env, async (gitDir) => {
      const run = (args: readonly string[]) =>
        runGit(["--git-dir", gitDir, "--no-replace-objects", ...args], { env, maxBuffer });
      const merge = ["merge-tree", "--write-tree", "--no-messages", "--name-only", "-z"];
      const output = await run([...merge, ours, theirs]).catch(conflictOutput);
      const [tree = "", ...conflicted] = splitPaths(output);
      const diff = ["diff", "--name-only", "--no-renames", "-z", tree, tipSha, "--"];
      return { changed: splitPaths(await run(diff)), conflicted: new Set(conflicted) };
    });
  } catch {
    return undefined;
  }
}
