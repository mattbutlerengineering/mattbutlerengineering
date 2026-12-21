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
 *
 * It judges the bytes at `HEAD:<path>`, not the worktree file. The worktree is
 * the wrong thing to read: running the `prettier --write` this gate prints and
 * then pushing WITHOUT committing would otherwise pass it while sending the
 * unformatted commit anyway — the same CI failure, one step later.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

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
  for (let i = 0; i + 2 < fields.length; i += 3) {
    // A real record always carries a value (`union`, `unspecified`, ...), so an
    // empty one is a truncated tail, not a path with no merge attribute.
    if (fields[i + 2] === "") continue;
    attrs[fields[i]] = fields[i + 2];
  }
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
 * Resolve prettier's Node API relative to the `.bin/prettier` shim so we load
 * prettier once in-process instead of spawning a cold Node+Prettier subprocess
 * per union path and per check.
 *
 * @param {string} prettierBin
 * @returns {Promise<{
 *   getFileInfo: (filePath: string, options?: Record<string, unknown>) => Promise<{ ignored: boolean, inferredParser: string | null }>,
 *   resolveConfig: (filePath: string) => Promise<Record<string, unknown> | null>,
 *   check: (source: string, options?: Record<string, unknown>) => Promise<boolean>,
 * }>}
 */
async function loadPrettier(prettierBin) {
  const entry = path.join(path.dirname(prettierBin), "..", "prettier", "index.mjs");
  return import(pathToFileURL(entry).href);
}

/**
 * Inspect each union path in-process with prettier's Node API.
 *
 * @param {string} cwd
 * @param {Awaited<ReturnType<typeof loadPrettier>>} prettier
 * @param {string[]} paths
 */
async function fileInfos(cwd, prettier, paths) {
  /** @type {Record<string, { ignored: boolean, inferredParser: string|null }>} */
  const infos = {};
  /** @type {string[]} */
  const unjudgeable = [];
  const ignoreFile = path.join(cwd, ".prettierignore");
  const ignoreOpts = existsSync(ignoreFile) ? { ignorePath: ignoreFile } : {};
  for (const p of paths) {
    const absPath = path.join(cwd, p);
    try {
      // Resolve config alongside file info so a malformed `.prettierrc` fails
      // closed here ("cannot judge"), matching `prettier --file-info` CLI.
      await prettier.resolveConfig(absPath);
      const info = await prettier.getFileInfo(absPath, { ...ignoreOpts, resolveConfig: true });
      infos[p] = { ignored: Boolean(info.ignored), inferredParser: info.inferredParser ?? null };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      unjudgeable.push(`${p}: ${reason.trim() || "no answer"}`);
    }
  }
  return { infos, unjudgeable };
}

/**
 * Prettier's verdict on the bytes at `HEAD:<p>` — what the push actually sends,
 * which is not necessarily what the worktree holds.
 *
 * @param {string} cwd
 * @param {Awaited<ReturnType<typeof loadPrettier>>} prettier
 * @param {string} p
 * @returns {Promise<"clean"|"unformatted"|"absent"|{ error: string }>}
 */
async function checkCommitted(cwd, prettier, p) {
  const show = spawnSync("git", ["show", `HEAD:${p}`], {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
  });
  // Not in HEAD (staged but uncommitted, or an unborn branch): nothing this
  // push carries, so nothing to judge.
  //
  // Scope: "what this push carries" holds for a push of the current branch,
  // which is the only form the repo's own instructions use. The pushed refs
  // would say for certain, but they arrive on the hook's stdin and the
  // direct-push guard ahead of this one owns it, so `git push origin
  // <some-other-branch>` is still judged against HEAD. CI's repo-audit
  // prettier step stays the backstop for that case.
  if (show.status !== 0) return "absent";

  const absPath = path.join(cwd, p);
  try {
    const config = (await prettier.resolveConfig(absPath)) ?? {};
    const clean = await prettier.check(show.stdout.toString("utf-8"), {
      ...config,
      filepath: absPath,
    });
    return clean ? "clean" : "unformatted";
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { error: reason.trim() || "prettier failed" };
  }
}

function defaultPrettierBin() {
  // The `.bin` shim, resolved from this script rather than from cwd, exactly as
  // check-prettier.mjs resolves it: the gate runs with cwd set to the repo being
  // checked, which in the test is a throwaway repo with no node_modules of its
  // own. Spelling it `node_modules/prettier/...` instead would read to knip as
  // an unlisted dependency of the `scripts` workspace.
  return path.join(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    "node_modules/.bin/prettier"
  );
}

/**
 * Run the union-merge prettier gate for `cwd`. Exported so unit tests can
 * exercise the in-process prettier flow with coverage while CLI seam tests
 * verify subprocess invocation.
 *
 * @param {{ cwd?: string, prettierBin?: string, logError?: (line: string) => void }} [options]
 * @returns {Promise<number>} exit code (0 clean, 1 refused)
 */
export async function runUnionMergeCheck(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const prettierBin = options.prettierBin ?? defaultPrettierBin();
  const logError = options.logError ?? ((line) => console.error(line));

  // A gate that cannot run its checker must say so, never pass. Without this,
  // every `--file-info` call fails, `infos` comes back empty and the gate exits
  // 0 in silence — exactly the state a worktree agent is in before
  // `pnpm bootstrap:worktree` (gotchas.md § Build: `isolation: "worktree"` has
  // no node_modules).
  if (!existsSync(prettierBin)) {
    logError("");
    logError("ERROR: cannot check merge=union files — prettier is not installed.");
    logError(`  Looked for: ${prettierBin}`);
    logError("  Fix: pnpm install (in a worktree: pnpm bootstrap:worktree)");
    logError("");
    return 1;
  }

  const tracked = trackedFiles(cwd);
  if (tracked.length === 0) return 0;

  const attrs = mergeAttributes(cwd, tracked);
  const unionPaths = tracked.filter((p) => attrs[p] === "union");
  if (unionPaths.length === 0) return 0;

  const prettier = await loadPrettier(prettierBin);

  const { infos, unjudgeable } = await fileInfos(cwd, prettier, unionPaths);
  if (unjudgeable.length > 0) {
    logError("");
    logError("ERROR: cannot judge a merge=union file — prettier gave no answer.");
    for (const line of unjudgeable) logError(`  ${line}`);
    logError("");
    logError("  Fix whatever stops prettier running (often a malformed .prettierrc),");
    logError("  or push with --no-verify if you accept CI catching it instead.");
    logError("");
    return 1;
  }

  const targets = unionFormattablePaths(unionPaths, attrs, infos);
  if (targets.length === 0) return 0;

  /** @type {string[]} */
  const unformatted = [];
  for (const p of targets) {
    const verdict = await checkCommitted(cwd, prettier, p);
    if (verdict === "unformatted") unformatted.push(p);
    else if (typeof verdict === "object") {
      logError("");
      logError(`ERROR: cannot judge ${p} — ${verdict.error}`);
      logError("");
      return 1;
    }
  }
  if (unformatted.length === 0) return 0;

  logError("");
  logError("ERROR: a merge=union file is not prettier-clean in the commit being pushed:");
  for (const p of unformatted) logError(`  ${p}`);
  logError("");
  logError("  git merge does not run pre-commit, so a union merge's output is the one");
  logError("  thing lint-staged never formats. CI's repo-audit prettier step fails on it");
  logError("  a full round-trip later.");
  logError("");
  logError(`  Fix: pnpm exec prettier --write ${unformatted.join(" ")}`);
  logError("  then stage it and amend or add a commit — this checks the committed");
  logError("  bytes, so formatting the worktree alone will not clear it.");
  logError("");
  logError("Emergency bypass: git push --no-verify");
  logError("");
  return 1;
}

// Not the repo's usual `import.meta.url === `file://${process.argv[1]}``: that
// compares a percent-encoded URL against a decoded path, so any checkout path
// holding a space or non-ASCII character makes main() silently never run. A
// gate must not fail open, so this one resolves both sides to real paths.
if (
  process.argv[1] &&
  realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exit(await runUnionMergeCheck());
}
