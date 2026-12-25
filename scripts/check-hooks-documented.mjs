#!/usr/bin/env node

/**
 * Finds `.claude/hooks/*` scripts wired in `.claude/settings.json` or
 * dispatched from `.claude/hooks/post-edit.sh` that no instruction file
 * (CLAUDE.md, AGENTS.md, docs/agents-reference.md, docs/claude-reference.md,
 * docs/claude-reference/*.md, .claude/rules/*.md) mentions in backticks.
 *
 * 6 of 15 active hook scripts had zero mentions anywhere (#13760):
 * `pre-bash-guard.sh`, `gate-slot.mjs`, `verify-push-sha.sh`,
 * `worktree-bootstrap-hint.sh`, `check-instruction-budget.sh`,
 * `run-related-tests.sh`. A newly wired hook with no doc update is the same
 * drift class `check-automation-labels-documented.mjs` catches for
 * workflow `--label` literals; this is the hooks-directory analogue.
 *
 * BASELINE holds hooks this check already found undocumented that this fix
 * did not address (pre-existing, out of scope here): `hook-input.mjs` is a
 * thin wrapper whose real, tested logic lives in `scripts/hook-input.mjs`
 * (documented there, not under its own name).
 *
 * Hermetic: reads only the repo tree (via the CLI entry point below).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const BASELINE = ["hook-input.mjs"];

const HOOK_SCRIPT_REF = /\.claude\/hooks\/([\w.-]+\.(?:sh|mjs))/g;

/**
 * @param {string} settingsJsonText - contents of .claude/settings.json
 * @param {string} postEditShText - contents of .claude/hooks/post-edit.sh
 * @returns {string[]} distinct `.claude/hooks/<name>` basenames referenced
 *   in either file, sorted
 */
export function extractWiredHookScripts(settingsJsonText, postEditShText) {
  const found = new Set();
  for (const text of [settingsJsonText, postEditShText]) {
    for (const match of text.matchAll(HOOK_SCRIPT_REF)) {
      found.add(match[1]);
    }
  }
  return [...found].sort();
}

/**
 * @param {object} opts
 * @param {string[]} opts.scripts - hook script basenames wired in the repo
 * @param {string} opts.docsContent - concatenated instruction-file contents
 * @param {string[]} [opts.baseline] - scripts known-undocumented and out of scope
 * @returns {string[]} scripts neither documented nor baselined
 */
export function findUndocumentedHooks({ scripts, docsContent, baseline = BASELINE }) {
  // Consume backticks in pairs, left to right, so prose lying between two
  // separate spans is never read as code.
  const codeSpans = [...docsContent.matchAll(/(`+)([^\n]*?)\1/g)].map((match) => match[2]);
  // A span may hold the bare name (`post-edit.sh`) or a path-prefixed form
  // (`.claude/hooks/post-edit.sh`); either counts as documented.
  return scripts.filter(
    (script) => !baseline.includes(script) && !codeSpans.some((span) => span.includes(script))
  );
}

const INSTRUCTION_FILES = [
  "CLAUDE.md",
  "AGENTS.md",
  "docs/agents-reference.md",
  "docs/claude-reference.md",
];
const INSTRUCTION_DIRS = ["docs/claude-reference", ".claude/rules"];

function readInstructionFilesText(root) {
  const chunks = [];
  for (const rel of INSTRUCTION_FILES) {
    const file = path.join(root, rel);
    if (fs.existsSync(file)) chunks.push(fs.readFileSync(file, "utf8"));
  }
  for (const rel of INSTRUCTION_DIRS) {
    const dir = path.join(root, rel);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (entry.endsWith(".md")) chunks.push(fs.readFileSync(path.join(dir, entry), "utf8"));
    }
  }
  return chunks.join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const settingsJsonText = fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8");
  const postEditShText = fs.readFileSync(path.join(ROOT, ".claude/hooks/post-edit.sh"), "utf8");
  const scripts = extractWiredHookScripts(settingsJsonText, postEditShText);
  const docsContent = readInstructionFilesText(ROOT);
  const findings = findUndocumentedHooks({ scripts, docsContent });
  for (const finding of findings) process.stdout.write(`${finding}\n`);
  process.exitCode = findings.length === 0 ? 0 : 1;
}
