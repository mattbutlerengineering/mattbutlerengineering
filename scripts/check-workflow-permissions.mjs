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
 *   - workflow-run-fork-guard: a `workflow_run` job that can follow a pull
 *     request's run says in its `if` which repo it accepts (`head_repository`),
 *     or takes pushes only. A branch filter is no guard: a fork can name its
 *     branch `main` (#14618).
 *   - workflow-run-fork-code: such a job checks out or downloads what the run
 *     produced only when the run came from this repo.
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

/** Events whose run carries the pull request's own code, a fork's included. */
const PR_CODE_EVENTS = ["pull_request", "pull_request_review", "pull_request_review_comment"];
const HEAD_REPO = String.raw`github\.event\.workflow_run\.head_repository\.full_name`;
/** Terms a fork's `workflow_run` can't satisfy: this repo, a push, or another event. */
const EXCLUDES_FORKS = [
  new RegExp(`^${HEAD_REPO}\\s*==\\s*github\\.repository$`),
  /^github\.event\.workflow_run\.event\s*==\s*'push'$/,
  /^github\.event_name\s*==\s*'(?!workflow_run')\w+'$/,
];
/** Also accepts a side that names forks or Dependabot, so takes them on purpose. */
const NAMES_SOURCE = [
  ...EXCLUDES_FORKS,
  new RegExp(`^${HEAD_REPO}\\s*!=\\s*github\\.repository$`),
  /^github\.event\.workflow_run\.actor\.login\s*==\s*'dependabot\[bot\]'$/,
];
const RUN_HEAD_REF = /workflow_run\.(?:head_|pull_requests)/;
const RUN_ID_REF = /workflow_run\.id\b/;
const GH_RUN_DOWNLOAD = /\bgh\s+run\s+download\b/;
const GIT_GETS_CODE = /\bgit\s+(?:-C\s+\S+\s+)?(?:fetch|pull|checkout|switch|worktree|clone)\b/;

/** Splits on `operator` outside parentheses. */
function splitTerms(text, operator) {
  const terms = [""];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    if (text[i] === ")") depth--;
    if (depth === 0 && text.startsWith(operator, i)) {
      terms.push("");
      i += operator.length - 1;
    } else {
      terms[terms.length - 1] += text[i];
    }
  }
  return terms.map((term) => term.trim());
}

/**
 * True when one of `accepted` must hold for `condition` to hold: on every `||`
 * side, or in some `&&` term. An unknown term proves nothing.
 */
function requiresOneOf(accepted, condition) {
  const holds = (part) => requiresOneOf(accepted, part);
  const text = condition.trim();
  const sides = splitTerms(text, "||");
  if (sides.length > 1) return sides.every(holds);
  const terms = splitTerms(text, "&&");
  if (terms.length > 1) return terms.some(holds);
  if (text.startsWith("(") && text.endsWith(")")) return holds(text.slice(1, -1));
  return accepted.some((pattern) => pattern.test(text));
}

/**
 * True when a step gets code or artifacts from the triggering run. This is a
 * list of known forms, not a proof: `github-script`, third-party actions and
 * local actions are not read.
 */
function usesRunCode(step, env) {
  const run = String(step.run ?? "");
  if (GH_RUN_DOWNLOAD.test(run) || GH_PR_CHECKOUT.test(run)) return true;
  const envHasHead = Object.values({ ...env, ...step.env }).some((v) =>
    RUN_HEAD_REF.test(String(v))
  );
  if (GIT_GETS_CODE.test(run)) return envHasHead || RUN_HEAD_REF.test(run);
  if (step.uses?.startsWith("actions/checkout")) {
    return [step.with.ref, step.with.repository]
      .map((value) => String(value ?? ""))
      .some(
        (value) =>
          RUN_HEAD_REF.test(value) ||
          value.includes("refs/pull/") ||
          (envHasHead && /\benv\./.test(value))
      );
  }
  if (step.uses?.startsWith("actions/download-artifact")) {
    return RUN_ID_REF.test(String(step.with["run-id"] ?? ""));
  }
  return false;
}

/** Fork findings (rule, message) for a workflow that can follow a pull request's run. */
function forkRunFindings(workflow) {
  return Object.entries(workflow.jobs).flatMap(([id, job]) => {
    const condition = String(job.if ?? "")
      .trim()
      .replace(/^\$\{\{([\s\S]*)\}\}$/, "$1");
    if (requiresOneOf(EXCLUDES_FORKS, condition)) return [];
    const found = [];
    if (!requiresOneOf(NAMES_SOURCE, condition)) {
      found.push([
        "workflow-run-fork-guard",
        `job \`${id}\` can follow a fork's run: require \`github.event.workflow_run.head_repository.full_name == github.repository\` wherever its \`if\` accepts \`workflow_run\``,
      ]);
    }
    if (job.steps.some((step) => usesRunCode(step, { ...workflow.env, ...job.env }))) {
      found.push([
        "workflow-run-fork-code",
        `job \`${id}\` gets code or artifacts from a run a fork can start`,
      ]);
    }
    return found;
  });
}

/** Names of the workflows under `texts` that run a pull request's own code. */
function pullRequestWorkflowNames(texts) {
  const workflows = texts.map(parseWorkflow);
  return {
    known: new Set(workflows.map((w) => w.name)),
    onPullRequest: new Set(
      workflows.filter((w) => PR_CODE_EVENTS.some((event) => event in w.on)).map((w) => w.name)
    ),
  };
}

/** True when `workflow` follows one that runs on pull requests, or one it can't find. */
function followsPullRequests(workflow, names) {
  if (!("workflow_run" in workflow.on)) return false;
  const followed = [workflow.on.workflow_run.workflows ?? []].flat();
  return followed.some((name) => !names?.known.has(name) || names.onPullRequest.has(name));
}

/**
 * Pure check for one workflow's text — returns findings, never logs or exits.
 * Without `names`, every followed workflow is taken to run on pull requests.
 */
export function checkWorkflow(file, text, names) {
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

  if (followsPullRequests(workflow, names)) {
    for (const [rule, message] of forkRunFindings(workflow)) add(rule, message);
  }
  return findings;
}

/** Raw findings across every workflow under `root`, before the allowlist. */
function findRawWorkflowGaps(root = DEFAULT_ROOT) {
  const dir = join(root, WORKFLOWS_PATH);
  const files = listWorkflowFiles(dir).map((file) => ({
    file,
    text: readFileSync(join(dir, file), "utf-8"),
  }));
  const names = pullRequestWorkflowNames(files.map(({ text }) => text));
  return files.flatMap(({ file, text }) => checkWorkflow(file, text, names));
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
