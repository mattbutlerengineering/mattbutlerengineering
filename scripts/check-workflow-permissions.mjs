#!/usr/bin/env node

/**
 * Architecture fitness test: every `.github/workflows/*.yml` is least-privilege.
 * Decision and rejected alternatives:
 * docs/adr/ADR-066-static-sites-ship-a-baseline-of-security-headers.md
 * (Enforcement section; the issue named it ADR-063, the ADR on main is 066).
 *
 * Rules (the identifier is always "workflow"; the allowlist is per file):
 *   - permissions-missing: a top-level `permissions:` block is declared, so the
 *     token never silently inherits the repo default.
 *   - pr-target-head-checkout: a `pull_request_target` workflow never checks
 *     out the PR head (`github.event.pull_request.head.*`, `refs/pull/...`, or
 *     `gh pr checkout`), which would run untrusted code with a privileged token.
 *   - permissions-write-all: no workflow or job sets `permissions: write-all`.
 *
 * Existing gaps live in `scripts/workflow-permissions-allowlist.json` (rule,
 * then file). A gap not in it fails; an entry matching no real gap also fails
 * (stale), so the list only shrinks.
 *
 * Usage: node scripts/check-workflow-permissions.mjs [--root <dir>] [--write-allowlist]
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
const ALLOWLIST_PATH = "scripts/workflow-permissions-allowlist.json";
const WORKFLOWS_PATH = join(".github", "workflows");
const PR_HEAD_REF = /github\.(?:event\.pull_request|head_ref)|pull_request\.head|refs\/pull\//;
/** `gh pr checkout` fetches and checks out the PR head; `git fetch refs/pull/N/head` (data only) is fine. */
const GH_PR_CHECKOUT = /\bgh\s+pr\s+checkout\b/;
const WRITE_ALL = "write-all";

/** True when a step checks out something that resolves to the PR head. */
function checksOutPrHead(step) {
  if (!step.uses?.startsWith("actions/checkout")) return false;
  return [step.with.ref, step.with.repository].some((value) =>
    PR_HEAD_REF.test(String(value ?? ""))
  );
}

/** True when a step runs `gh pr checkout`, which checks out the PR head. */
function runsPrCheckout(step) {
  return GH_PR_CHECKOUT.test(String(step.run ?? ""));
}

/** Pure check for one workflow's text — returns findings, never logs or exits. */
export function checkWorkflow(file, text) {
  const workflow = parseWorkflow(text);
  const findings = [];
  const add = (rule, message) => findings.push({ rule, file, identifier: "workflow", message });

  if (workflow.permissions === null) {
    add("permissions-missing", "no top-level `permissions:` block");
  }

  if (
    workflow.permissions === WRITE_ALL ||
    Object.values(workflow.jobs).some((job) => job.permissions === WRITE_ALL)
  ) {
    add("permissions-write-all", "`permissions: write-all` grants every scope");
  }

  const headCheckout =
    "pull_request_target" in workflow.on &&
    Object.values(workflow.jobs).some((job) =>
      job.steps.some((step) => checksOutPrHead(step) || runsPrCheckout(step))
    );
  if (headCheckout) {
    add("pr-target-head-checkout", "`pull_request_target` workflow checks out the PR head");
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

/** Allowlist document for the current gaps (rule -> file -> ["workflow"]). */
function buildAllowlist(findings) {
  const rules = {};
  for (const { rule, file, identifier } of findings) {
    ((rules[rule] ??= {})[file] ??= []).push(identifier);
  }
  const sorted = Object.fromEntries(
    Object.keys(rules)
      .sort()
      .map((rule) => [
        rule,
        Object.fromEntries(
          Object.keys(rules[rule])
            .sort()
            .map((file) => [file, rules[rule][file]])
        ),
      ])
  );
  return {
    _comment:
      "Ratchet allowlist for scripts/check-workflow-permissions.mjs (ADR-066). Entries only shrink: fix the gap, delete the entry.",
    ...sorted,
  };
}

function rootFromArgs(argv) {
  const index = argv.indexOf("--root");
  return index === -1 ? DEFAULT_ROOT : argv[index + 1];
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-workflow-permissions.mjs");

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
      name: "Workflow permissions",
      findings,
      formatFinding: (f) =>
        f.kind === "violation"
          ? `${f.file}: [${f.rule}] ${f.message}`
          : `${f.file}: [${f.rule}] allowlist entry "${f.identifier}" no longer matches a real gap — remove it`,
      passMessage: "PASS: Every workflow is least-privilege or allowlisted.",
      failMessage:
        "FAIL: Workflow permissions check found issues.\n" +
        "Fix the workflow, or if the gap is pre-existing debt, add it to\n" +
        `${ALLOWLIST_PATH} (per rule and file) and file a burn-down issue.\n` +
        "A stale allowlist entry means the gap is already fixed — delete the entry.",
    })
  );
}
