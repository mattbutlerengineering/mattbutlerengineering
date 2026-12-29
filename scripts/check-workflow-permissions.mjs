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
 *   - workflow-run-untrusted-code: a `workflow_run` job that a fork PR's run can
 *     reach never checks out that run's head or downloads its artifacts, unless
 *     its `if:` limits it to this repo's own branches (#14618). A branch filter
 *     does not count: a fork can name its branch `main`. A ref passed through
 *     an env var is not seen.
 *   - workflow-run-fork-unchecked: every such job's `if:` looks at
 *     `workflow_run.head_repository`, whatever the job runs.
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
const FORK_EVENTS = ["pull_request", "pull_request_target"];
const RUN_HEAD_REF = /workflow_run\.(?:head_|pull_requests)/;
const RUN_ID_REF = /workflow_run\.id/;
const GIT_HEAD_CHECKOUT = /\bgit\s+(?:checkout|switch|reset|merge|worktree)\b.*workflow_run\.head_/;
const GH_RUN_DOWNLOAD = /\bgh\s+run\s+download\b/;
const HEAD_REPO = String.raw`github\.event\.workflow_run\.head_repository\.full_name`;
const SAME_REPO = new RegExp(`^${HEAD_REPO}\\s*==\\s*github\\.repository$`);
const MENTIONS_HEAD_REPO = new RegExp(`${HEAD_REPO}\\s*[!=]=`);
const OTHER_EVENT = /^github\.event_name\s*==\s*'(?!workflow_run')\w+'$/;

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

/** True when a `workflow_run` step brings in code or files from the run that triggered it. */
function takesFromTriggeringRun(step) {
  const uses = step.uses ?? "";
  const input = (name) => String(step.with[name] ?? "");
  if (uses.startsWith("actions/checkout")) {
    return ["ref", "repository"].some(
      (name) => RUN_HEAD_REF.test(input(name)) || PR_HEAD_REF.test(input(name))
    );
  }
  if (uses.startsWith("actions/download-artifact")) return RUN_ID_REF.test(input("run-id"));
  const script = String(step.run ?? "");
  return runsPrCheckout(step) || GH_RUN_DOWNLOAD.test(script) || GIT_HEAD_CHECKOUT.test(script);
}

/** Splits an expression on `operator` outside parentheses and quoted strings. */
function splitTopLevel(expression, operator) {
  const parts = [""];
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < expression.length; i++) {
    const char = expression[i];
    if (char === "'") quoted = !quoted;
    else if (!quoted && char === "(") depth++;
    else if (!quoted && char === ")") depth--;
    if (!quoted && depth === 0 && expression.startsWith(operator, i)) {
      parts.push("");
      i += operator.length - 1;
    } else {
      parts[parts.length - 1] += char;
    }
  }
  return parts;
}

/** Drops `${{ }}` and any parentheses around the whole expression. */
function unwrap(expression) {
  let text = String(expression ?? "")
    .trim()
    .replace(/^\$\{\{([\s\S]*)\}\}$/, "$1")
    .trim();
  while (text.startsWith("(") && closesAtEnd(text)) text = text.slice(1, -1).trim();
  return text;
}

/** True when the parenthesis that opens `text` is closed by its last character. */
function closesAtEnd(text) {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "'") quoted = !quoted;
    else if (!quoted && text[i] === "(") depth++;
    else if (!quoted && text[i] === ")" && --depth === 0) return i === text.length - 1;
  }
  return false;
}

/** True when the condition can only hold for this repo's own runs, or for another event. */
function provesSameRepo(condition) {
  const text = unwrap(condition);
  const alternatives = splitTopLevel(text, "||");
  if (alternatives.length > 1) return alternatives.every(provesSameRepo);
  const required = splitTopLevel(text, "&&");
  if (required.length > 1) return required.some(provesSameRepo);
  return SAME_REPO.test(text) || OTHER_EVENT.test(text);
}

/** True when every way into the job looks at the head repository, or is for another event. */
function looksAtHeadRepo(condition) {
  return splitTopLevel(unwrap(condition), "||").every(
    (alternative) => MENTIONS_HEAD_REPO.test(alternative) || provesSameRepo(alternative)
  );
}

/** True when a fork PR's run can trigger this workflow through `workflow_run`. */
function followsForkRuns(workflow, forkTriggered) {
  if (!("workflow_run" in workflow.on)) return false;
  const upstreams = [workflow.on.workflow_run?.workflows ?? []].flat();
  return !forkTriggered || upstreams.some((name) => forkTriggered.has(name));
}

/**
 * Names of the workflows under `texts` that run for a PR, so a fork can start them.
 * An unnamed workflow is known to `workflow_run` by its path.
 */
function forkTriggeredNames(texts) {
  return new Set(
    texts
      .map(([file, text]) => ({ file, workflow: parseWorkflow(text) }))
      .filter(({ workflow }) => FORK_EVENTS.some((event) => event in workflow.on))
      .map(({ file, workflow }) => workflow.name ?? `.github/workflows/${file}`)
  );
}

/**
 * Pure check for one workflow's text; returns findings, never logs or exits.
 * `forkTriggered` names the workflows a fork PR can start; without it, any upstream counts.
 */
export function checkWorkflow(file, text, forkTriggered) {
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

  if (followsForkRuns(workflow, forkTriggered)) {
    const jobs = Object.entries(workflow.jobs);
    const names = (matching) => matching.map(([name]) => `\`${name}\``).join(", ");
    const untrusted = jobs.filter(
      ([, job]) => !provesSameRepo(job.if) && job.steps.some(takesFromTriggeringRun)
    );
    if (untrusted.length > 0) {
      add(
        "workflow-run-untrusted-code",
        `${names(untrusted)} takes code or artifacts from a run a fork PR can start; require \`github.event.workflow_run.head_repository.full_name == github.repository\``
      );
    }
    const unchecked = jobs.filter(([, job]) => !looksAtHeadRepo(job.if));
    if (unchecked.length > 0) {
      add(
        "workflow-run-fork-unchecked",
        `${names(unchecked)} can follow a fork PR's run but its \`if:\` never checks \`github.event.workflow_run.head_repository.full_name\``
      );
    }
  }
  return findings;
}

/** Raw findings across every workflow under `root`, before the allowlist. */
function findRawWorkflowGaps(root = DEFAULT_ROOT) {
  const dir = join(root, WORKFLOWS_PATH);
  const texts = listWorkflowFiles(dir).map((file) => [
    file,
    readFileSync(join(dir, file), "utf-8"),
  ]);
  const forkTriggered = forkTriggeredNames(texts);
  return texts.flatMap(([file, text]) => checkWorkflow(file, text, forkTriggered));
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
