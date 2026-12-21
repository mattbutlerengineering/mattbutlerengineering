#!/usr/bin/env node

/**
 * Architecture fitness test: every `.github/workflows/*.yml` follows three
 * authoring rules. Decision and rejected alternatives:
 * docs/adr/ADR-064-workflow-hygiene-is-a-ratcheted-repo-audit-check.md.
 *
 * Rules (identifier in parentheses is what the allowlist records):
 *   - job-timeout: every job that runs steps sets `timeout-minutes` (job id).
 *     Reusable-workflow call jobs (`uses:`) cannot set it and are exempt.
 *   - permissions-write-all: no `permissions: write-all`, top-level
 *     ("workflow") or on a job (job id).
 *   - permissions-missing: a top-level `permissions:` is present ("workflow"),
 *     so the token never silently inherits the repo default.
 *   - concurrency-missing: a workflow triggered by `pull_request` or `push`
 *     has a top-level `concurrency:` group ("workflow").
 *
 * Existing gaps live in `scripts/workflow-hygiene-allowlist.json` (rule, then
 * file, then identifier). A gap not in it fails; an entry matching no real gap
 * also fails (stale), so the list only shrinks.
 *
 * Usage: node scripts/check-workflow-hygiene.mjs [--root <dir>] [--write-allowlist]
 * Exit code: 0 when every rule passes or is allowlisted, 1 otherwise
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";
import { listWorkflowFiles, parseWorkflow } from "./lib/workflow.mjs";
import { applyAllowlist } from "./check-dockerfile-hygiene.mjs";

export { applyAllowlist };

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST_PATH = "scripts/workflow-hygiene-allowlist.json";
const WORKFLOWS_PATH = join(".github", "workflows");
const GATED_EVENTS = ["pull_request", "pull_request_target", "push"];

const isWriteAll = (permissions) => permissions === "write-all";

/** Pure check for one workflow's text — returns findings, never logs or exits. */
export function checkWorkflow(file, text) {
  const workflow = parseWorkflow(text);
  const findings = [];
  const add = (rule, identifier, message) => findings.push({ rule, file, identifier, message });

  if (workflow.permissions === null) {
    add("permissions-missing", "workflow", "no top-level `permissions:` block");
  } else if (isWriteAll(workflow.permissions)) {
    add("permissions-write-all", "workflow", "top-level `permissions: write-all`");
  }

  if (GATED_EVENTS.some((event) => event in workflow.on) && workflow.concurrency === null) {
    add(
      "concurrency-missing",
      "workflow",
      "triggers on pull_request/pull_request_target/push but has no `concurrency:`"
    );
  }

  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (job.uses === undefined && job["timeout-minutes"] === undefined) {
      add("job-timeout", id, `job \`${id}\` has no \`timeout-minutes\``);
    }
    if (isWriteAll(job.permissions)) {
      add("permissions-write-all", id, `job \`${id}\` sets \`permissions: write-all\``);
    }
  }
  return findings;
}

/** Raw findings across every workflow under `root`, before the allowlist. */
function findRawWorkflowGaps(root = DEFAULT_ROOT) {
  const dir = join(root, WORKFLOWS_PATH);
  return listWorkflowFiles(dir).flatMap((file) =>
    checkWorkflow(file, readFileSync(join(dir, file), "utf-8"))
  );
}

/** Reads the ratchet allowlist; an absent file means no known gaps. */
function loadAllowlist(root = DEFAULT_ROOT) {
  const path = join(root, ALLOWLIST_PATH);
  if (!existsSync(path)) return {};
  const { _comment, ...rules } = JSON.parse(readFileSync(path, "utf-8"));
  return rules;
}

/** Allowlist document for the current gaps (rule -> file -> sorted identifiers). */
function buildAllowlist(findings) {
  const rules = {};
  for (const { rule, file, identifier } of findings) {
    const byFile = (rules[rule] ??= {});
    (byFile[file] ??= []).push(identifier);
  }
  const sorted = Object.fromEntries(
    Object.keys(rules)
      .sort()
      .map((rule) => [
        rule,
        Object.fromEntries(
          Object.keys(rules[rule])
            .sort()
            .map((file) => [file, [...rules[rule][file]].sort()])
        ),
      ])
  );
  return {
    _comment:
      "Ratchet allowlist for scripts/check-workflow-hygiene.mjs (ADR-064). Entries only shrink: fix the gap, delete the entry.",
    ...sorted,
  };
}

function rootFromArgs(argv) {
  const index = argv.indexOf("--root");
  return index === -1 ? DEFAULT_ROOT : argv[index + 1];
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-workflow-hygiene.mjs");

if (isMain) {
  const root = rootFromArgs(process.argv);
  const raw = findRawWorkflowGaps(root);

  if (process.argv.includes("--write-allowlist")) {
    writeFileSync(join(root, ALLOWLIST_PATH), `${JSON.stringify(buildAllowlist(raw), null, 2)}\n`);
    process.stdout.write(`Wrote ${ALLOWLIST_PATH} with ${raw.length} gaps.\n`);
    process.exit(0);
  }

  const { newViolations, staleEntries } = applyAllowlist(raw, loadAllowlist(root));
  const findings = [
    ...newViolations.map((v) => ({ ...v, kind: "violation" })),
    ...staleEntries.map((s) => ({ ...s, kind: "stale" })),
  ];

  process.exit(
    runCheck({
      name: "Workflow hygiene",
      findings,
      formatFinding: (f) =>
        f.kind === "violation"
          ? `${f.file}: [${f.rule}] ${f.message}`
          : `${f.file}: [${f.rule}] allowlist entry "${f.identifier}" no longer matches a real gap — remove it`,
      passMessage: "PASS: Every workflow passes hygiene rules or is allowlisted.",
      failMessage:
        "FAIL: Workflow hygiene check found issues.\n" +
        "Fix the workflow, or if the gap is pre-existing debt, add it to\n" +
        `${ALLOWLIST_PATH} (per rule and file) and file a burn-down issue.\n` +
        "A stale allowlist entry means the gap is already fixed — delete the entry.",
    })
  );
}
