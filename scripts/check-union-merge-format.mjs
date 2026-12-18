#!/usr/bin/env node
/**
 * `pre-push` gate: a `merge=union` path must be prettier-clean.
 *
 * Why this exists at all, when pre-commit already runs `prettier --write` over
 * every staged file: git does NOT run `pre-commit` for an automatic merge
 * commit, and `merge=union` is the only merge strategy in this repo that
 * synthesizes content neither side ever formatted. Union concatenates both
 * sides' appended lines, so one routine's closing paragraph ends up directly
 * above another's `## heading` with no blank line between — which prettier
 * rejects. Every other automatic merge takes one side's already-formatted
 * text, and a conflicted merge is finished with `git commit`, which does run
 * pre-commit.
 *
 * `pre-merge-commit` cannot repair it: git commits the tree it already
 * computed and discards index changes made by that hook (verified
 * 2026-12-18), so the hook's only power is to abort a merge the caller would
 * then have to redo. Refusing the push instead costs one `prettier --write`.
 *
 * Scope is deliberately the union paths only, not the push's whole diff:
 * pre-commit already covers every non-merge commit, so a wider scan would add
 * cost on every push without adding coverage.
 *
 * Checked, not written: a push-time rewrite would leave the pushed commit and
 * the working tree disagreeing.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Union-merged paths prettier can actually parse.
 *
 * The metrics JSONL files carry `merge=union` too (one independent object per
 * line is exactly what union is for) and prettier has no parser for `.jsonl`,
 * so they drop out here rather than being force-fed to `--check`.
 *
 * @param {string[]} paths tracked repo-relative paths
 * @param {Record<string, string>} mergeAttr path → `git check-attr merge` value
 * @param {Record<string, { ignored: boolean, inferredParser: string|null }>} fileInfo
 * @returns {string[]}
 */
export function unionFormattablePaths(paths, mergeAttr, fileInfo) {
  return paths.filter((p) => {
    if (mergeAttr[p] !== "union") return false;
    const info = fileInfo[p];
    return Boolean(info) && !info.ignored && info.inferredParser !== null;
  });
}

/**
 * `git check-attr merge -z --stdin` emits NUL-separated <path> <attr> <value>
 * triples.
 *
 * @param {string} out
 * @returns {Record<string, string>}
 */
export function parseCheckAttr(out) {
  const fields = out.split("\0");
  /** @type {Record<string, string>} */
  const attrs = {};
  for (let i = 0; i + 2 < fields.length; i += 3) attrs[fields[i]] = fields[i + 2];
  return attrs;
}

/** @param {string} cwd @returns {string[]} */
function trackedFiles(cwd) {
  return execFileSync("git", ["ls-files", "-z"], {
    cwd,
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean);
}

/** @param {string} cwd @param {string[]} paths */
function mergeAttributes(cwd, paths) {
  const out = execFileSync("git", ["check-attr", "merge", "-z", "--stdin"], {
    cwd,
    input: paths.join("\0"),
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return parseCheckAttr(out);
}

/**
 * @param {string} text
 * @returns {{ ignored: boolean, inferredParser: string|null }|null}
 */
export function parseFileInfo(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * `prettier --file-info` answers one path per call, so this only ever runs for
 * the handful of paths that already carry `merge=union`.
 *
 * @param {string} cwd @param {string} prettierBin @param {string[]} paths
 */
function fileInfos(cwd, prettierBin, paths) {
  /** @type {Record<string, { ignored: boolean, inferredParser: string|null }>} */
  const infos = {};
  for (const p of paths) {
    const r = spawnSync(prettierBin, ["--file-info", p], { cwd, encoding: "utf-8" });
    if (r.status !== 0) continue;
    // An unparseable answer means "cannot judge this path": leave it out, so
    // the gate stays quiet rather than guessing.
    const parsed = parseFileInfo(r.stdout);
    if (parsed) infos[p] = parsed;
  }
  return infos;
}

function main() {
  const cwd = process.cwd();
  // The `.bin` shim, resolved from this script rather than from cwd, exactly as
  // check-prettier.mjs resolves it: the gate runs with cwd set to the repo being
  // checked, which in the test is a throwaway repo with no node_modules of its
  // own. Spelling it `node_modules/prettier/...` instead would read to knip as
  // an unlisted dependency of the `scripts` workspace.
  const prettierBin = path.join(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    "node_modules/.bin/prettier"
  );

  // A gate that cannot run its checker must say so, never pass. Without this,
  // every `--file-info` call fails, `infos` comes back empty and the gate exits
  // 0 in silence — exactly the state a worktree agent is in before
  // `pnpm bootstrap:worktree` (gotchas.md § Build: `isolation: "worktree"` has
  // no node_modules).
  if (!existsSync(prettierBin)) {
    console.error("");
    console.error("ERROR: cannot check merge=union files — prettier is not installed.");
    console.error(`  Looked for: ${prettierBin}`);
    console.error("  Fix: pnpm install (in a worktree: pnpm bootstrap:worktree)");
    console.error("");
    return 1;
  }

  const tracked = trackedFiles(cwd);
  if (tracked.length === 0) return 0;

  const attrs = mergeAttributes(cwd, tracked);
  const unionPaths = tracked.filter((p) => attrs[p] === "union");
  if (unionPaths.length === 0) return 0;

  // `git ls-files` reads the index, so a union path deleted from the worktree
  // but not yet staged is still listed. Handing it to `--check` makes prettier
  // exit non-zero with "No files matching the pattern", which this gate would
  // then report as a formatting problem — a wrong diagnosis, and a `--write`
  // fix command that fails too.
  const targets = unionFormattablePaths(
    unionPaths,
    attrs,
    fileInfos(cwd, prettierBin, unionPaths)
  ).filter((p) => existsSync(path.join(cwd, p)));
  if (targets.length === 0) return 0;

  const check = spawnSync(prettierBin, ["--check", ...targets], {
    cwd,
    encoding: "utf-8",
  });
  if (check.status === 0) return 0;

  process.stdout.write(check.stdout ?? "");
  process.stderr.write(check.stderr ?? "");
  console.error("");
  console.error("ERROR: a merge=union file is not prettier-clean.");
  console.error("");
  console.error("  git merge does not run pre-commit, so a union merge's output is the one");
  console.error("  thing lint-staged never formats. CI's repo-audit prettier step fails on it");
  console.error("  a full round-trip later.");
  console.error("");
  console.error(`  Fix: pnpm exec prettier --write ${targets.join(" ")}`);
  console.error("  then stage it and amend or add a commit.");
  console.error("");
  console.error("Emergency bypass: git push --no-verify");
  console.error("");
  return 1;
}

// Not the repo's usual `import.meta.url === `file://${process.argv[1]}``: that
// compares a percent-encoded URL against a decoded path, so any checkout path
// holding a space or non-ASCII character makes main() silently never run. A
// gate must not fail open, so this one resolves both sides to real paths.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
