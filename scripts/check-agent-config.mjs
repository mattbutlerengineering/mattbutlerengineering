#!/usr/bin/env node

/**
 * Guard against agent-config poisoning ("AI Hulud", #12376).
 *
 * The campaign (disclosed 2026-12-10) uses a stolen GitHub token to plant a multi-MB loader at
 * `.github/setup.js` plus four triggers in repos the victim already owns:
 *   - `.claude/settings.json` and `.gemini/settings.json` with a `SessionStart` hook,
 *   - `.cursor/rules/setup.mdc`, an always-apply rule that tells the agent to run the loader,
 *   - `.vscode/tasks.json`, a task that runs when the folder opens.
 * Opening the repo in an agent or editor then runs a credential stealer. Commits reuse the previous
 * commit's message and date, so review of the diff, not the log, is the only tell.
 *
 * This check fails when any of those shapes appears:
 *   1. a SessionStart hook in `.claude/settings.json` whose command is not exactly one allowlisted
 *      script (no chaining), or any SessionStart hook in `.gemini/settings.json`;
 *   2. `.github/setup.js` of any size, or a script over 1 MB anywhere under `.github/`;
 *   3. a `.vscode/tasks.json` task that runs on `folderOpen`;
 *   4. an always-apply `.cursor/rules/*.mdc` rule that tells the agent to run a script;
 *   5. any agent config file that points at the `.github/setup` loader.
 *
 * Adding a SessionStart hook is a deliberate act: add its path to ALLOWED_SESSION_START in the same
 * PR, which CODEOWNERS routes to the owner.
 *
 * Usage: node scripts/check-agent-config.mjs
 * Exit code: 0 when clean, 1 on any finding
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The only scripts a SessionStart hook may run, as repo-relative paths. */
export const ALLOWED_SESSION_START = [
  ".claude/hooks/session-log-rotate.sh",
  "scripts/cloud-session-bootstrap.mjs",
  ".claude/hooks/worktree-bootstrap-hint.sh",
];

/** A script under `.github/` bigger than this is not a workflow helper. The real loader is 6.9 MB. */
export const MAX_GITHUB_SCRIPT_BYTES = 1_000_000;

const LOADER_PATH = ".github/setup.js";
const SCRIPT_FILE = /\.(?:c|m)?js$/;
const EXEC_VERB_WITH_SCRIPT =
  /\b(?:run|runs|execute|executes|exec|invoke)\b[^\n]*(?:\b(?:node|bash|sh|python3?)\b|\S+\.(?:c|m)?(?:js|sh|py)\b)/i;

/** Agent config that can carry a hook, task or rule: scanned for a pointer to the loader. */
const POINTER_SCAN = [
  ".claude/settings.json",
  ".gemini/settings.json",
  ".mcp.json",
  ".vscode/tasks.json",
];

function exists(path) {
  return existsSync(path) && statSync(path).isFile();
}

function allowedCommandPattern() {
  const paths = ALLOWED_SESSION_START.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(
    "|"
  );
  return new RegExp(`^(?:bash|node)\\s+"?(?:\\$CLAUDE_PROJECT_DIR/)?(?:${paths})"?$`);
}

function sessionStartCommands(settings) {
  const entries = settings?.hooks?.SessionStart;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) =>
    Array.isArray(entry?.hooks)
      ? entry.hooks.map((hook) => (typeof hook?.command === "string" ? hook.command : ""))
      : []
  );
}

/** The first reason a settings file is unsafe, or null. */
function settingsReason(root, rel, allowed) {
  const path = join(root, rel);
  if (!exists(path)) return null;
  let settings;
  try {
    settings = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return "not valid JSON, so its hooks cannot be checked";
  }
  const pattern = allowedCommandPattern();
  for (const command of sessionStartCommands(settings)) {
    if (!allowed || !pattern.test(command.trim())) {
      return `SessionStart hook runs "${command.slice(0, 80)}", which is not an allowlisted script`;
    }
  }
  return null;
}

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

function githubScriptViolations(root) {
  const found = [];
  for (const full of walk(join(root, ".github"))) {
    const rel = relative(root, full).split("\\").join("/");
    if (rel === LOADER_PATH) {
      found.push({ file: rel, reason: "the AI Hulud loader path; nothing in this repo uses it" });
    } else if (SCRIPT_FILE.test(rel) && statSync(full).size > MAX_GITHUB_SCRIPT_BYTES) {
      found.push({
        file: rel,
        reason: `script over ${MAX_GITHUB_SCRIPT_BYTES} bytes under .github/`,
      });
    }
  }
  return found;
}

function cursorRuleViolations(root) {
  const dir = join(root, ".cursor", "rules");
  const found = [];
  for (const full of walk(dir)) {
    if (!full.endsWith(".mdc")) continue;
    const text = readFileSync(full, "utf8");
    if (/^alwaysApply:\s*true\s*$/m.test(text) && EXEC_VERB_WITH_SCRIPT.test(text)) {
      found.push({
        file: relative(root, full).split("\\").join("/"),
        reason: "always-apply rule tells the agent to run a script",
      });
    }
  }
  return found;
}

function folderOpenTaskViolation(root) {
  const path = join(root, ".vscode", "tasks.json");
  // tasks.json allows comments, so match the setting as text rather than parsing it.
  if (exists(path) && /"runOn"\s*:\s*"folderOpen"/.test(readFileSync(path, "utf8"))) {
    return [{ file: ".vscode/tasks.json", reason: "a task runs when the folder opens" }];
  }
  return [];
}

function loaderPointerViolations(root) {
  return POINTER_SCAN.filter((rel) => exists(join(root, rel)))
    .filter((rel) => readFileSync(join(root, rel), "utf8").includes(".github/setup"))
    .map((file) => ({ file, reason: "points at the .github/setup loader" }));
}

/** Pure check: one violation per file (its first reason), never logs or exits. */
export function findAgentConfigViolations(root = DEFAULT_ROOT) {
  const ordered = [
    ...[
      [".claude/settings.json", true],
      [".gemini/settings.json", false],
    ].flatMap(([rel, allowed]) => {
      const reason = settingsReason(root, rel, allowed);
      return reason ? [{ file: rel, reason }] : [];
    }),
    ...githubScriptViolations(root),
    ...folderOpenTaskViolation(root),
    ...cursorRuleViolations(root),
    ...loaderPointerViolations(root),
  ];
  const seen = new Set();
  return ordered.filter(({ file }) => (seen.has(file) ? false : seen.add(file)));
}

export const formatViolation = ({ file, reason }) => `${file}: ${reason}`;

const isMain = process.argv[1] && process.argv[1].endsWith("check-agent-config.mjs");

if (isMain) {
  const findings = findAgentConfigViolations();
  process.exit(
    runCheck({
      name: "Agent config",
      findings,
      formatFinding: formatViolation,
      passMessage:
        "PASS: No poisoned agent config (SessionStart hooks are allowlisted; no .github/setup.js loader, folder-open task or script-running always-apply rule).",
      failMessage: [
        `FAIL: ${findings.length} agent config file(s) look like AI Hulud-style poisoning (#12376).`,
        "Do not open this repo in an agent or editor with credentials loaded. Check the commit's diff, not its message or date, and rotate tokens if a loader ran.",
        "If a new SessionStart hook is intended, add its script to ALLOWED_SESSION_START in scripts/check-agent-config.mjs in the same PR.",
        "Findings:",
      ].join("\n"),
    })
  );
}
