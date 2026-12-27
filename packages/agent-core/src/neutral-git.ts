/**
 * Git calls that must not depend on settings the agent can write: an empty
 * repository, and only the settings handed in.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGit } from "./run-git.js";

export type GitSettings = readonly (readonly [key: string, value: string])[];

/** `runGit` sets these the same way, so replacing its entries must restate them. */
const HOOKS_OFF: GitSettings = [
  ["core.hooksPath", "/dev/null"],
  ["core.fsmonitor", "false"],
];

/**
 * Environment under which git reads no global or system config file, only
 * `settings`, and never prompts. These outrank repository config.
 */
export function neutralEnv(settings: GitSettings): Readonly<Record<string, string>> {
  const all: GitSettings = [...settings, ...HOOKS_OFF];
  const pairs = all.flatMap(([key, value], index) => [
    [`GIT_CONFIG_KEY_${index}`, key],
    [`GIT_CONFIG_VALUE_${index}`, value],
  ]);
  return {
    ...Object.fromEntries(pairs),
    GIT_CONFIG_COUNT: String(all.length),
    GIT_CONFIG_PARAMETERS: "",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
}

/** The object store shared by a worktree and the repository it belongs to. */
export async function commonObjectsDir(worktreePath: string): Promise<string> {
  const args = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
  return join(await runGit(args, { cwd: worktreePath }), "objects");
}

/** Runs `use` with the path of a fresh empty bare repository. */
export async function withNeutralRepo<T>(
  env: Readonly<Record<string, string>>,
  use: (gitDir: string) => Promise<T>
): Promise<T> {
  const gitDir = await mkdtemp(join(tmpdir(), "neutral-git-"));
  try {
    await runGit(["init", "--bare", "--quiet", "--template=", gitDir], { env });
    return await use(gitDir);
  } finally {
    await rm(gitDir, { recursive: true, force: true });
  }
}
