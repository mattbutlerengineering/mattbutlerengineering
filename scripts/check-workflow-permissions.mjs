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
 *   - workflow-run-fork-unchecked: every `workflow_run` job's `if:` compares
 *     `workflow_run.head_repository` with this repo (#14618). Following a
 *     trusted workflow, or only branch `main`, is not enough: GitHub does
 *     not rule out a fork PR adding a workflow with that name on such a branch.
 *   - workflow-run-untrusted-code: a `workflow_run` job that a fork's run can
 *     reach uses no actions and fetches no code or files.
 *   - workflow-run-fork-concurrency: a `workflow_run` workflow's concurrency
 *     group gives each fork run a group of its own. A skipped run still joins
 *     its group, where it cancels a pending or running one.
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
/** Commands that could bring in another repo's code or a run's artifacts. */
const FETCHES_FILES = /\b(?:git|curl|wget)\s|\bgh\s+(?:run|repo|pr)\s|artifacts|tarball|zipball/;
const HEAD_REPO = String.raw`github\.event\.workflow_run\.head_repository\.full_name`;
const SAME_REPO = new RegExp(`^${HEAD_REPO}\\s*==\\s*github\\.repository$`);
const OTHER_REPO = new RegExp(`^${HEAD_REPO}\\s*!=\\s*github\\.repository$`);
const OTHER_EVENT = /^github\.event_name\s*(?:==\s*'(?!workflow_run')\w+'|!=\s*'workflow_run')$/;
/** Opens a concurrency group by sending each fork run to its own, unique group. */
const FORK_GROUP = new RegExp(
  `^\\$\\{\\{\\s*\\(github\\.event_name == 'workflow_run' && ${HEAD_REPO} != github\\.repository && format\\('[\\w-]+-\\{0\\}', github\\.run_id\\)\\) \\|\\| `
);
const BOT_ACTOR = /^github\.event\.workflow_run\.actor\.login\s*==\s*'[\w-]+\[bot\]'$/;
/** With one of these, a job runs even though a job it needs was skipped. */
const STATUS_FUNCTION = /\b(?:always|cancelled|failure|success)\s*\(/;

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

/** True unless a step is a plain script that fetches no code or files. */
function couldTakeFiles(step) {
  return Boolean(step.uses) || FETCHES_FILES.test(String(step.run ?? ""));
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

/** True when the job only runs for forks (and named bots), so it admits them on purpose. */
function isForkOnly(alternative) {
  return splitTopLevel(unwrap(alternative), "&&").some((term) => {
    const atoms = splitTopLevel(unwrap(term), "||").map(unwrap);
    return (
      atoms.some((atom) => OTHER_REPO.test(atom)) &&
      atoms.every((atom) => OTHER_REPO.test(atom) || BOT_ACTOR.test(atom))
    );
  });
}

/** Names of the jobs a fork's run can never start, directly or through the jobs they need. */
function sameRepoJobs(jobs) {
  const safe = new Set();
  const isSafe = ([name, job]) =>
    !safe.has(name) &&
    (provesSameRepo(job.if) ||
      (!STATUS_FUNCTION.test(String(job.if ?? "")) && job.needs.some((need) => safe.has(need))));
  for (let found = jobs.filter(isSafe); found.length > 0; found = jobs.filter(isSafe)) {
    for (const [name] of found) safe.add(name);
  }
  return safe;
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

  if ("workflow_run" in workflow.on) {
    const jobs = Object.entries(workflow.jobs);
    const safe = sameRepoJobs(jobs);
    const reachable = jobs.filter(([name]) => !safe.has(name));
    const names = (matching) => matching.map(([name]) => `\`${name}\``).join(", ");

    const unchecked = reachable.filter(
      ([, job]) =>
        !splitTopLevel(unwrap(job.if), "||").every(
          (alternative) => provesSameRepo(alternative) || isForkOnly(alternative)
        )
    );
    if (unchecked.length > 0) {
      add(
        "workflow-run-fork-unchecked",
        `a fork PR's run can start ${names(unchecked)}; require \`github.event.workflow_run.head_repository.full_name == github.repository\` in its \`if:\``
      );
    }
    const group = workflow.concurrency?.group ?? workflow.concurrency;
    if (group && !FORK_GROUP.test(group)) {
      add(
        "workflow-run-fork-concurrency",
        "a fork PR's run can cancel a real one; start `concurrency.group` with an arm that gives it its own group (see pulumi-up.yml)"
      );
    }
    const untrusted = reachable.filter(([, job]) => job.steps.some(couldTakeFiles));
    if (untrusted.length > 0) {
      add(
        "workflow-run-untrusted-code",
        `${names(untrusted)} can take code or artifacts from a fork PR's run`
      );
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
