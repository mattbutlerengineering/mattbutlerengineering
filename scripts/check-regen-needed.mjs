#!/usr/bin/env node
/**
 * check-regen-needed.mjs — Print "full" or "check" for pnpm regen gating.
 *
 * Usage (implement-queue worker):
 *   REGEN_MODE=$(node scripts/check-regen-needed.mjs)
 *   if [ "$REGEN_MODE" = "full" ]; then
 *     pnpm regen               # diff touches generated-artifact sources
 *   else
 *     pnpm regen --check       # fast path: test-only or unrelated changes
 *   fi
 *
 * Prints "full" when the change set intersects the generated-artifact source
 * paths defined in regen-manifest.mjs; "check" when only test files or other
 * non-source paths changed.
 *
 * The change set is the UNION of committed (`origin/main...HEAD`), staged
 * (`--cached`), unstaged, and untracked files — not just the committed range.
 * #7263 measured the committed-only version answering "check" on an
 * uncommitted packages/types edit that a full regen then proved drifted four
 * artifacts: a worker that asks before committing must not be handed the
 * fast path. Fail closed: if any git query errors, answer "full".
 *
 * The source list (REGEN_SOURCE_PREFIXES / REGEN_SOURCE_EXCLUDES) is the
 * canonical definition in regen-manifest.mjs — do not duplicate it here.
 */

import { execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { affectedFamilies } from "./regen-manifest.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

/**
 * Returns the deduplicated list of manifest family ids whose inputs intersect
 * `changedFiles`.
 *
 * @param {string[]} changedFiles - File paths relative to repo root.
 * @returns {string[]}
 */
export function affectedFamilyIds(changedFiles) {
  return affectedFamilies(changedFiles).map((family) => family.id);
}

/**
 * Returns true if any file in `changedFiles` is a generated-artifact source:
 * a path that, when changed, could cause `pnpm regen` to produce different output.
 *
 * Two branches:
 *   empty intersection → returns false → caller should run `pnpm regen --check`
 *   non-empty intersection → returns true → caller should run `pnpm regen` (or selective families)
 *
 * @param {string[]} changedFiles - File paths relative to repo root.
 * @returns {boolean}
 */
export function needsFullRegen(changedFiles) {
  return affectedFamilyIds(changedFiles).length > 0;
}

/**
 * The git queries whose union is the change set. Exported for the test.
 * `--no-renames` matters: with rename detection on, `--name-only` prints only
 * the rename DESTINATION, so `git mv <regen source> <non-source>` would hide
 * the source-side deletion — which still drifts that package's artifacts —
 * from the decision (#7313 review). Disabling it reports delete(old)+add(new).
 */
export const CHANGE_SET_GIT_ARGS = [
  ["diff", "--name-only", "--no-renames", "origin/main...HEAD"], // committed on the branch
  ["diff", "--name-only", "--no-renames", "--cached"], // staged
  ["diff", "--name-only", "--no-renames"], // unstaged edits to tracked files
  ["ls-files", "--others", "--exclude-standard"], // untracked
];

/**
 * Collects the union of all four change sources. `runGit` takes a git argv
 * array and returns stdout; any throw means the change set cannot be proven
 * complete, so the caller must treat the answer as "full" (fail closed).
 *
 * @param {(args: string[]) => string} runGit
 * @returns {string[]}
 */
export function collectChangedFiles(runGit) {
  const files = new Set();
  for (const args of CHANGE_SET_GIT_ARGS) {
    for (const line of runGit(args).trim().split("\n")) {
      if (line) files.add(line);
    }
  }
  return [...files];
}

// Entry point: gather the change set and print the gating decision.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const listFamilies = process.argv.includes("--families");
  try {
    const files = collectChangedFiles((args) =>
      execFileSync("git", args, { cwd: ROOT, encoding: "utf8" })
    );
    const ids = affectedFamilyIds(files);
    if (listFamilies) {
      process.stdout.write(ids.join(",") + "\n");
    } else {
      process.stdout.write((ids.length > 0 ? "full" : "check") + "\n");
    }
  } catch {
    // Change set unknowable -> fail closed to full regen.
    process.stdout.write((listFamilies ? "all" : "full") + "\n");
  }
}
