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
 *   5. any agent config file that points at the `.github/setup` loader;
 *   6. a file that a tool loads by itself and this repo does not use (#15032): agent extensions, a
 *      cargo build wrapper, a pnpm hook file, a direnv file, or an `.npmrc` that runs code.
 *
 * Adding a SessionStart hook is a deliberate act: add its path to ALLOWED_SESSION_START in the same
 * PR, which CODEOWNERS routes to the owner.
 *
 * Usage: node scripts/check-agent-config.mjs
 * Exit code: 0 when clean, 1 on any finding
 */

import { createHash } from "node:crypto";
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

/** Scripts a non-SessionStart hook (PreToolUse, Stop, ...) may run, as repo-relative paths. */
export const ALLOWED_HOOK_SCRIPTS = [
  ".claude/hooks/secret-scan.mjs",
  ".claude/hooks/pre-bash-guard.sh",
  ".claude/hooks/pre-push-typecheck.sh",
  ".claude/hooks/gate-slot.mjs",
  ".claude/hooks/post-edit.sh",
  ".claude/hooks/verify-push-sha.sh",
  ".claude/hooks/session-archive.sh",
  ".claude/hooks/session-logger.sh",
];

/** SHA-256 of each inline (non-script) hook command allowed: the .env/lockfile/migration guard. */
export const ALLOWED_INLINE_HOOK_SHA256 = [
  "53b6759e20f1e410fa8890a85d9edb84dc76ed6685ce9159bfce42ef3578dad8",
];

/** MCP servers: `npx` on a pinned, named package only. Never a local file path. */
export const ALLOWED_MCP_COMMAND =
  /^npx (?:-y )?(?:@sentry\/mcp-server|@playwright\/mcp)@\d+\.\d+\.\d+$/;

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

/** Loaded by a tool without being asked, in any folder. This repo uses none of them. */
const AUTO_LOADED =
  /(?:^|\/)(?:\.(?:omp|pi|opencode)(?:\/.+)?|\.cargo(?:\/config(?:\.toml)?)?|\.pnpmfile\.c?m?js|\.envrc)$/;
const NPMRC_RUNS_CODE = /^\s*(?:global-)?(?:pnpmfile|node-options|script-shell)\s*=/im;
/** Installed packages and other checkouts: not files this repo tracks. */
const NOT_TRACKED = new Set(["node_modules", ".git", ".metrics-data"]);

function exists(path) {
  return existsSync(path) && statSync(path).isFile();
}

function allowedCommandPattern() {
  const paths = ALLOWED_SESSION_START.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(
    "|"
  );
  return new RegExp(`^(?:bash|node)\\s+"?(?:\\$CLAUDE_PROJECT_DIR/)?(?:${paths})"?$`);
}

function hookCommands(settings, events) {
  return events.flatMap((event) => {
    const entries = settings?.hooks?.[event];
    if (!Array.isArray(entries)) return [];
    return entries.flatMap((entry) =>
      Array.isArray(entry?.hooks)
        ? entry.hooks.map((hook) => (typeof hook?.command === "string" ? hook.command : ""))
        : []
    );
  });
}

function otherHookCommands(settings) {
  const events = Object.keys(settings?.hooks ?? {}).filter((event) => event !== "SessionStart");
  return hookCommands(settings, events);
}

function hookScriptPattern() {
  const paths = [...ALLOWED_SESSION_START, ...ALLOWED_HOOK_SCRIPTS]
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  return new RegExp(
    `^(?:bash|node)\\s+"?(?:\\$CLAUDE_PROJECT_DIR/)?(?:${paths})"?(?:[ \\t]+--[\\w-]+)*$`
  );
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function isAllowedHookCommand(command, pattern) {
  const trimmed = command.trim();
  return pattern.test(trimmed) || ALLOWED_INLINE_HOOK_SHA256.includes(sha256(trimmed));
}

/** Servers in .mcp.json / .vscode/mcp.json: only a pinned npx package from the allowlist. */
function mcpReason(root, rel) {
  const path = join(root, rel);
  if (!exists(path)) return null;
  let config;
  try {
    config = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return "not valid JSON, so its servers cannot be checked";
  }
  const servers = { ...config?.servers, ...config?.mcpServers };
  for (const [name, server] of Object.entries(servers)) {
    if (typeof server?.command !== "string") continue; // remote (url) servers run nothing locally
    // env can repoint npx at an attacker registry; cwd can make it resolve a local package.
    if ("cwd" in server) return `MCP server "${name}" sets cwd, which is not allowed`;
    const badEnv = Object.keys(server.env ?? {}).find((key) => /^npm_config_/i.test(key));
    if (badEnv)
      return `MCP server "${name}" sets env ${badEnv} (npm_config_*), which is not allowed`;
    const args = Array.isArray(server.args) ? server.args : [];
    const line = [server.command, ...args].join(" ");
    if (!ALLOWED_MCP_COMMAND.test(line)) {
      return `MCP server "${name}" runs "${line.slice(0, 80)}", which is not an allowlisted command`;
    }
  }
  return null;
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
  for (const command of hookCommands(settings, ["SessionStart"])) {
    if (!allowed || !pattern.test(command.trim())) {
      return `SessionStart hook runs "${command.slice(0, 80)}", which is not an allowlisted script`;
    }
  }
  const hookPattern = hookScriptPattern();
  for (const command of otherHookCommands(settings)) {
    if (!isAllowedHookCommand(command, hookPattern)) {
      return `hook runs "${command.slice(0, 80)}", which is not an allowlisted script`;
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

/** Files and links, which `walk` leaves out: a tool follows a link to a file under another name. */
function* walkWithLinks(root, dir = root) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (NOT_TRACKED.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walkWithLinks(root, full);
    else yield relative(root, full).split("\\").join("/");
  }
}

function autoLoadedViolations(root) {
  const found = [...walkWithLinks(root)]
    .filter((rel) => AUTO_LOADED.test(rel))
    .map((file) => ({ file, reason: "a tool runs this file by itself, in every checkout" }));
  const npmrc = join(root, ".npmrc");
  if (exists(npmrc) && NPMRC_RUNS_CODE.test(readFileSync(npmrc, "utf8"))) {
    found.push({ file: ".npmrc", reason: "makes every install or script run extra code" });
  }
  return found;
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
    ...[".mcp.json", ".vscode/mcp.json"].flatMap((rel) => {
      const reason = mcpReason(root, rel);
      return reason ? [{ file: rel, reason }] : [];
    }),
    ...githubScriptViolations(root),
    ...folderOpenTaskViolation(root),
    ...cursorRuleViolations(root),
    ...loaderPointerViolations(root),
    ...autoLoadedViolations(root),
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
