#!/usr/bin/env node

/**
 * Finds `--label` literals passed to `file-issue-cli.mjs` across
 * `.github/workflows/*.yml` that docs/claude-reference.md's label tables
 * don't mention, for the weekly claude-md-sync.yml drift check.
 *
 * `claude-md-sync.yml` applies the `claude-md-sync` label via
 * `file-issue-cli.mjs --label "claude-md-sync"`, but the label never got a
 * row in docs/claude-reference.md's "GitHub Labels" tables. A workflow's
 * own `--label` literal is the actual source of truth for what automation
 * applies, so compare it to the docs directly rather than re-deriving it by
 * hand each time.
 *
 * BASELINE holds labels this check already found undocumented that this fix
 * did not address (pre-existing, out of scope here) — see docs/routines/
 * fix-protocol.md section 4b ("scope it to the paths you fixed ... add the
 * hits to the rule's baseline"). A label used via a shell variable
 * (`--label "$LABEL"`) can't be checked statically and is skipped, not
 * baselined.
 *
 * Hermetic: reads only the repo tree (via the CLI entry point below).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readTablesDoc } from "./check-claude-md-table-drift.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const BASELINE = [
  "agent-regression",
  "ai-audit",
  "auto-health",
  "blocking",
  "dependencies",
  "docs",
  "priority:critical",
  "production-health",
  "reflection-review",
  "urgent",
];

/**
 * @param {string} workflowsText - concatenated contents of every workflow file
 * @returns {string[]} distinct `--label` literal values, comma-splits included,
 *   excluding shell-variable references
 */
export function extractLabelLiterals(workflowsText) {
  const found = new Set();
  for (const match of workflowsText.matchAll(/--label "([^"]+)"/g)) {
    for (const value of match[1].split(",")) {
      if (!value.startsWith("$")) found.add(value);
    }
  }
  return [...found].sort();
}

/**
 * @param {object} opts
 * @param {string[]} opts.labels - labels found in workflow `--label` literals
 * @param {string} opts.docsContent - docs/claude-reference.md contents
 * @param {string[]} [opts.baseline] - labels known-undocumented and out of scope
 * @returns {string[]} labels neither documented nor baselined
 */
export function findUndocumentedAutomationLabels({ labels, docsContent, baseline = BASELINE }) {
  return labels.filter((label) => {
    if (baseline.includes(label)) return false;
    return !docsContent.includes(`\`${label}\``);
  });
}

function readWorkflowsText(root) {
  const dir = path.join(root, ".github", "workflows");
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .map((f) => fs.readFileSync(path.join(dir, f), "utf8"))
    .join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const docsContent = readTablesDoc(ROOT);
  const labels = extractLabelLiterals(readWorkflowsText(ROOT));
  const findings = findUndocumentedAutomationLabels({ labels, docsContent });
  for (const finding of findings) process.stdout.write(`${finding}\n`);
  process.exitCode = findings.length === 0 ? 0 : 1;
}
