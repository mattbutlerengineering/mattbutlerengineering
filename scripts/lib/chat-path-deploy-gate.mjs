#!/usr/bin/env node
/**
 * Decides whether a deploy's changed files touch the chat path, so
 * `.github/workflows/chat-path-deploy-probe.yml` can run a small live chat
 * probe only on the deploys that can move a chat answer (#11917).
 *
 * The daily 9-prompt `chat-probe.yml` run stays untouched and un-gated
 * (pinned by `chat-probe-workflow.test.mjs`'s "never per deploy" assertion):
 * this is a separate, narrower workflow keyed to
 * `services/agent/evals/chat/trigger-paths.json`, the same list
 * `chat-eval.yml` uses for its PR-time gate (#11947).
 *
 * `chat-path-deploy-probe.yml` runs this with a bare `node`, no
 * `pnpm install` step (same convention as `chat-probe.mjs` and
 * `file-issue-cli.mjs` — see the latter's module doc). `githubPathPatternToRegExp`
 * below is therefore a deliberate copy of `check-workflow-paths-coverage.mjs`'s
 * function of the same name, not an import of it: that module's own import
 * graph reaches `js-yaml`, a bare npm specifier this workflow never installs
 * (pinned by `workflow-deps.test.mjs`). Keep the two in sync by hand; both are
 * tiny and have not changed since #8880.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Convert a GitHub Actions path-filter pattern to an anchored RegExp.
 * GitHub semantics: `*` matches anything except `/`, `**` matches anything
 * including `/`, `?` matches one non-`/` character.
 *
 * @param {string} pattern
 * @returns {RegExp}
 */
export function githubPathPatternToRegExp(pattern) {
  let out = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        out += ".*";
        i += 1;
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

/**
 * @param {string[]} changedFiles repo-relative paths
 * @param {string[]} triggerPatterns GitHub Actions path-filter patterns
 * @returns {boolean}
 */
export function changedFilesMatchChatPath(changedFiles, triggerPatterns) {
  const regexes = triggerPatterns.map(githubPathPatternToRegExp);
  return changedFiles.some((f) => regexes.some((re) => re.test(f)));
}

/**
 * CLI entry: writes "true\n" or "false\n".
 *
 * Diffs the deploy commit's parent against itself (every merge to main here
 * is a single squash commit — `gotchas-ci-merge.md` "Merging" — so that is
 * exactly the deploy's change set) against the chat trigger-path patterns.
 * Fails closed: a git error that leaves the change set unknowable writes
 * "true" (run the probe) rather than silently skipping a deploy that might
 * have moved the chat path — same fail-closed direction as
 * `check-regen-needed.mjs`.
 *
 * @param {string[]} argv
 * @param {{ diff: (sha: string) => string[], triggerPatterns: string[], write?: (s: string) => void }} deps
 */
export function runCli(argv, deps) {
  const sha = argv[0];
  if (!sha) throw new Error("usage: chat-path-deploy-gate.mjs <sha>");
  const write = deps.write ?? ((s) => process.stdout.write(s));
  let changedFiles;
  try {
    changedFiles = deps.diff(sha);
  } catch {
    write("true\n");
    return;
  }
  write(`${changedFilesMatchChatPath(changedFiles, deps.triggerPatterns)}\n`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const TRIGGER_PATHS_FILE = new URL(
    "../../services/agent/evals/chat/trigger-paths.json",
    import.meta.url
  );
  const triggerPatterns = JSON.parse(readFileSync(TRIGGER_PATHS_FILE, "utf-8")).paths;
  runCli(process.argv.slice(2), {
    diff: (sha) =>
      execFileSync("git", ["diff", "--name-only", "--no-renames", `${sha}^`, sha], {
        encoding: "utf-8",
      })
        .trim()
        .split("\n")
        .filter(Boolean),
    triggerPatterns,
  });
}
