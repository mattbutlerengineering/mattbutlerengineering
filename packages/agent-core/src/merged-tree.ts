/**
 * For a session whose base holds commits main lacks and which then took in a
 * newer main: neither commit alone is what it started from, their merge is.
 */

import { join } from "node:path";
import { neutralEnv, withNeutralRepo } from "./neutral-git.js";
import { runGit } from "./run-git.js";

/** Splits a NUL-separated (`-z`) git listing. */
export function splitPaths(output: string): readonly string[] {
  return output
    .split("\0")
    .map((path) => path.replace(/^\n+/, ""))
    .filter((path) => path !== "");
}

/**
 * Paths where `tip` differs from the merge of `ours` and `theirs`, or
 * `undefined` when there is no clean merge to compare with. Merged in an empty
 * repository: merge drivers in the worktree's config would run commands here.
 */
export async function changedSinceMerge(
  worktreePath: string,
  ours: string,
  theirs: string,
  tip: string,
  maxBuffer: number
): Promise<readonly string[] | undefined> {
  try {
    const inWorktree = (args: readonly string[]) =>
      runGit(["--no-replace-objects", ...args], { cwd: worktreePath });
    const commonDir = await inWorktree(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const tipSha = await inWorktree(["rev-parse", "--verify", `${tip}^{commit}`]);
    const env = {
      ...neutralEnv([["core.commitGraph", "false"]]),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: join(commonDir, "objects"),
      GIT_GRAFT_FILE: "/dev/null",
    };
    return await withNeutralRepo(env, async (gitDir) => {
      const run = (args: readonly string[]) =>
        runGit(["--git-dir", gitDir, "--no-replace-objects", ...args], { env, maxBuffer });
      // Exits non-zero on a conflict, which lands in the catch.
      const expected = await run(["merge-tree", "--write-tree", ours, theirs]);
      const diff = ["diff", "--name-only", "--no-renames", "-z", expected, tipSha, "--"];
      return splitPaths(await run(diff));
    });
  } catch {
    return undefined;
  }
}
