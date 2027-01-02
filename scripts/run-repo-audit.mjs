#!/usr/bin/env node
/**
 * `pnpm repo-audit` — runs every repository fitness check, always all of them.
 *
 * Before #5465 this was a 24-deep `&&` chain in package.json. `&&`
 * short-circuits, so the first failing check ended the run and the other 23
 * never executed: N independent findings cost N ~5-minute CI cycles, and a
 * skipped check reads exactly like a passing one in the log (the same hazard
 * `check-rialto-changeset.mjs` fails closed on, and that
 * `.claude/rules/gotchas.md` records for `infrastructure/worker`'s tests and
 * `rialto-web`'s Playwright specs). The checks are independent — none consumes
 * another's output — so there was never an ordering reason for the chain.
 *
 * `REPO_AUDIT_CHECKS` below is the source of truth for "is this check wired
 * into the audit?", the role package.json's script string used to play;
 * `scripts/__tests__/check-fitness-check-wiring.test.mjs` and the per-check
 * wiring tests read it.
 *
 * `pnpm audit --audit-level=high` deliberately stays OUT of this runner: it
 * lives in the standalone `audit:security` script so ci.yml's retry loop wraps
 * only the network-dependent registry call (#4993).
 *
 * Exit code is 0 iff every check passed, non-zero otherwise.
 */

import { spawn } from "node:child_process";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { BLOCKED_EXIT_CODES } from "./check-rialto-changeset.mjs";
import { BLOCKED_EXIT_CODES as DESTRUCTIVE_BLOCKED } from "./check-destructive-migrations.js";
import { BLOCKED_EXIT_CODES as MIGRATION_SAFETY_BLOCKED } from "./check-migration-safety.mjs";
import { UNVERIFIED_EXIT_CODES } from "./check-ready-label-exclusive.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Every check `pnpm repo-audit` runs, in order. `blocked` maps an exit code
 * to the reason a check reports an environmental blocker (e.g. a shallow
 * clone) — shown as BLOCKED, not FAIL, but still a non-zero run (#9203).
 *
 * `unverified` maps an exit code to the reason a check could not reach the
 * input it grades at all (e.g. `gh` cannot answer) — shown as UNVERIFIED and
 * named in the tally, never as PASS, but it does not redden the run (#9922).
 * The distinction from `blocked`: a blocked check could not be trusted to
 * grade a diff it CAN see, so the run fails closed; an unverified check never
 * saw its subject, and the environments where that happens (CCR sessions, CI
 * without a token) are not ones a red audit would help.
 *
 * @type {ReadonlyArray<{ name: string, command: string, args: string[], blocked?: Record<number, string>, unverified?: Record<number, string> }>}
 */
export const REPO_AUDIT_CHECKS = [
  { name: "prettier", command: "pnpm", args: ["check:prettier"] },
  { name: "check-circular-deps", command: "node", args: ["scripts/check-circular-deps.js"] },
  { name: "check-dep-versions", command: "node", args: ["scripts/check-dep-versions.js"] },
  { name: "check-env-sync", command: "node", args: ["scripts/check-env-sync.js"] },
  {
    name: "check-automation-labels-documented",
    command: "node",
    args: ["scripts/check-automation-labels-documented.mjs"],
  },
  {
    name: "check-mcp-json-wiring-documented",
    command: "node",
    args: ["scripts/check-mcp-json-wiring-documented.mjs"],
  },
  {
    name: "check-agents-reference-package-list",
    command: "node",
    args: ["scripts/check-agents-reference-package-list.mjs"],
  },
  {
    name: "check-hooks-documented",
    command: "node",
    args: ["scripts/check-hooks-documented.mjs"],
  },
  { name: "check-service-bindings", command: "node", args: ["scripts/check-service-bindings.js"] },
  {
    name: "check-analytics-bindings",
    command: "node",
    args: ["scripts/check-analytics-bindings.mjs"],
  },
  {
    name: "check-rate-limit-bindings",
    command: "node",
    args: ["scripts/check-rate-limit-bindings.mjs"],
  },
  {
    name: "check-destructive-migrations",
    command: "node",
    args: ["scripts/check-destructive-migrations.js"],
    blocked: {
      [DESTRUCTIVE_BLOCKED["base-unresolvable"]]:
        "base unresolvable — shallow clone or origin/main missing",
    },
  },
  {
    name: "check-migration-safety",
    command: "node",
    args: ["scripts/check-migration-safety.mjs"],
    blocked: {
      [MIGRATION_SAFETY_BLOCKED["base-unresolvable"]]:
        "base unresolvable — shallow clone or origin/main missing",
    },
  },
  { name: "check-dockerfile-deps", command: "node", args: ["scripts/check-dockerfile-deps.js"] },
  {
    name: "check-dockerfile-hygiene",
    command: "node",
    args: ["scripts/check-dockerfile-hygiene.mjs"],
  },
  {
    name: "check-resource-allowlist-ratchet",
    command: "node",
    args: ["scripts/check-resource-allowlist-ratchet.mjs"],
  },
  {
    name: "check-wrangler-config",
    command: "node",
    args: ["scripts/check-wrangler-config.mjs"],
  },
  {
    name: "check-edge-worker-prefix-boundary",
    command: "node",
    args: ["scripts/check-edge-worker-prefix-boundary.mjs"],
  },
  { name: "check-schema-compat", command: "node", args: ["scripts/check-schema-compat.js"] },
  { name: "check-ci-dispatch", command: "node", args: ["scripts/check-ci-dispatch.mjs"] },
  { name: "check-sri-built", command: "node", args: ["scripts/check-sri-built.mjs"] },
  {
    name: "check-hospitality-e2e-specs",
    command: "node",
    args: ["scripts/check-hospitality-e2e-specs.mjs"],
  },
  {
    name: "check-pipe-to-shell-pipefail",
    command: "node",
    args: ["scripts/check-pipe-to-shell-pipefail.mjs"],
  },
  { name: "check-action-pins", command: "node", args: ["scripts/check-action-pins.mjs"] },
  {
    name: "check-workflow-hygiene",
    command: "node",
    args: ["scripts/check-workflow-hygiene.mjs"],
  },
  {
    name: "check-pulumi-version-assertion",
    command: "node",
    args: ["scripts/check-pulumi-version-assertion.mjs"],
  },
  {
    name: "check-pulumi-resource-types",
    command: "node",
    args: ["scripts/check-pulumi-resource-types.mjs"],
  },
  {
    name: "check-pulumi-stack-config",
    command: "node",
    args: ["scripts/check-pulumi-stack-config.mjs"],
  },
  {
    name: "check-issue-filing-seam",
    command: "node",
    args: ["scripts/check-issue-filing-seam.mjs"],
  },
  { name: "check-workflow-deps", command: "node", args: ["scripts/check-workflow-deps.mjs"] },
  {
    name: "check-workflow-paths-coverage",
    command: "node",
    args: ["scripts/check-workflow-paths-coverage.mjs"],
  },
  { name: "check-hook-wiring", command: "node", args: ["scripts/check-hook-wiring.mjs"] },
  { name: "check-agent-config", command: "node", args: ["scripts/check-agent-config.mjs"] },
  { name: "check-hooks-active", command: "node", args: ["scripts/check-hooks-active.mjs"] },
  {
    name: "check-cursorrules-drift",
    command: "node",
    args: ["scripts/check-cursorrules-drift.mjs"],
  },
  {
    name: "check-deploy-secret-provisioning",
    command: "node",
    args: ["scripts/check-deploy-secret-provisioning.mjs"],
  },
  { name: "check-orphaned-tests", command: "node", args: ["scripts/check-orphaned-tests.mjs"] },
  {
    name: "check-orphaned-collectors",
    command: "node",
    args: ["scripts/check-orphaned-collectors.mjs"],
  },
  {
    name: "check-orphaned-cli-commands",
    command: "node",
    args: ["scripts/check-orphaned-cli-commands.mjs"],
  },
  {
    name: "check-audit-persistence-caller",
    command: "node",
    args: ["scripts/check-audit-persistence-caller.mjs"],
  },
  { name: "check-story-coverage", command: "node", args: ["scripts/check-story-coverage.mjs"] },
  {
    name: "check-phantom-tokens",
    command: "node",
    args: ["scripts/check-phantom-tokens.mjs"],
  },
  { name: "check-stylelint", command: "node", args: ["scripts/check-stylelint.mjs"] },
  {
    name: "check-control-heights",
    command: "node",
    args: ["scripts/check-control-heights.mjs"],
  },
  {
    name: "check-rialto-changeset",
    command: "node",
    args: ["scripts/check-rialto-changeset.mjs"],
    blocked: {
      [BLOCKED_EXIT_CODES.shallow]: "shallow clone — base unresolvable",
      [BLOCKED_EXIT_CODES["origin-main-missing"]]: "origin/main missing — base unresolvable",
      [BLOCKED_EXIT_CODES["diff-unreadable"]]: "diff unreadable — base resolved",
    },
  },
  { name: "check-changeset-tree", command: "node", args: ["scripts/check-changeset-tree.mjs"] },
  {
    name: "check-claude-md-table-drift",
    command: "node",
    args: ["scripts/check-claude-md-table-drift.mjs"],
  },
  { name: "check-ci-gate-coverage", command: "node", args: ["scripts/check-ci-gate-coverage.mjs"] },
  // check-queue-telemetry-dupes is not here: it reads queue-telemetry.jsonl from
  // the metrics-data branch, which `ci.yml` does not pull. It runs in
  // metrics-collectors.yml, right after the step that writes the data (#9815).
  {
    name: "check-workflow-pr-scope",
    command: "node",
    args: ["scripts/check-workflow-pr-scope.mjs"],
  },
  {
    name: "check-ready-label-exclusive",
    command: "node",
    args: ["scripts/check-ready-label-exclusive.mjs"],
    unverified: {
      [UNVERIFIED_EXIT_CODES["github-unreachable"]]:
        "gh unreachable — ready / human-blocked exclusivity not verified",
    },
  },
  { name: "check-memory-refs", command: "node", args: ["scripts/check-memory-refs.mjs"] },
  {
    name: "check-skill-references",
    command: "node",
    args: ["scripts/check-skill-references.mjs"],
  },
  { name: "check-i18n-catalogs", command: "node", args: ["scripts/check-i18n-catalogs.mjs"] },
  {
    name: "check-i18n-key-coverage",
    command: "node",
    args: ["scripts/check-i18n-key-coverage.mjs"],
  },
  { name: "boundaries", command: "pnpm", args: ["check:boundaries"] },
  {
    name: "check-boundaries-coverage",
    command: "node",
    args: ["scripts/check-boundaries-coverage.mjs"],
  },
  {
    name: "check-route-tools-test-coverage",
    command: "node",
    args: ["scripts/check-route-tools-test-coverage.mjs"],
  },
  {
    name: "check-reservations-service-helper-test-coverage",
    command: "node",
    args: ["scripts/check-reservations-service-helper-test-coverage.mjs"],
  },
  {
    name: "check-date-validation-coverage",
    command: "node",
    args: ["scripts/check-date-validation-coverage.mjs"],
  },
  {
    name: "check-duplicate-400-contract",
    command: "node",
    args: ["scripts/check-duplicate-400-contract.mjs"],
  },
  {
    name: "check-coverage-ratchet",
    command: "node",
    args: ["scripts/check-coverage-ratchet.mjs"],
  },
  {
    name: "check-chat-eval-paths",
    command: "node",
    args: ["scripts/check-chat-eval-paths.mjs"],
  },
  { name: "check-test-hygiene", command: "node", args: ["scripts/check-test-hygiene.mjs"] },
  {
    name: "check-security-headers",
    command: "node",
    args: ["scripts/check-security-headers.mjs"],
  },
  {
    name: "check-inline-style-csp",
    command: "node",
    args: ["scripts/check-inline-style-csp.mjs"],
  },
  {
    name: "check-workflow-permissions",
    command: "node",
    args: ["scripts/check-workflow-permissions.mjs"],
  },
  {
    name: "check-ts-escape-hatches",
    command: "node",
    args: ["scripts/check-ts-escape-hatches.mjs"],
  },
  {
    name: "check-no-chaos-markers",
    command: "node",
    args: ["scripts/check-no-chaos-markers.mjs"],
  },
  {
    name: "check-prisma-index-coverage",
    command: "node",
    args: ["scripts/check-prisma-index-coverage.mjs"],
  },
  {
    name: "check-observability-coverage",
    command: "node",
    args: ["scripts/check-observability-coverage.mjs"],
  },
  { name: "check-adr-index", command: "node", args: ["scripts/check-adr-index.mjs"] },
  { name: "check-kb", command: "node", args: ["scripts/check-kb.mjs"] },
  {
    name: "check-next-steps-package-refs",
    command: "node",
    args: ["scripts/check-next-steps-package-refs.mjs"],
  },
  {
    name: "check-visual-regression",
    command: "node",
    args: ["scripts/check-visual-regression.mjs"],
  },
];

/**
 * Shared by `runAllChecks` and `runAllChecksParallel`: maps one check's raw
 * `{ ok, detail }` outcome to the declared blocked/unverified/plain result.
 *
 * @param {{ name: string, blocked?: Record<number, string>, unverified?: Record<number, string> }} check
 * @param {{ ok: boolean, detail?: string }} outcome
 * @returns {{ name: string, ok: boolean, detail: string, blocked?: true, unverified?: true }}
 */
function classifyResult(check, { ok, detail = "" }) {
  const code = /^exit (\d+)$/.exec(detail)?.[1];
  const declared = (map) => (ok || code === undefined ? undefined : map?.[Number(code)]);
  const reason = declared(check.blocked);
  if (reason) return { name: check.name, ok, blocked: true, detail: reason };
  // Unverified is not a failure: the run stays green (`ok: true`) but the
  // check is never labelled or tallied as a pass.
  const unverified = declared(check.unverified);
  if (unverified) return { name: check.name, ok: true, unverified: true, detail: unverified };
  return { name: check.name, ok, detail };
}

/**
 * Run every check, never short-circuiting. A check that throws is recorded as
 * a failure and the remaining checks still run.
 *
 * @param {ReadonlyArray<{ name: string, command: string, args: string[] }>} checks
 * @param {(check: { name: string, command: string, args: string[] }) => { ok: boolean, detail?: string }} runCheck
 * @returns {{ name: string, ok: boolean, detail: string, blocked?: true, unverified?: true }[]}
 */
export function runAllChecks(checks, runCheck) {
  return checks.map((check) => {
    try {
      return classifyResult(check, runCheck(check));
    } catch (error) {
      return { name: check.name, ok: false, detail: error instanceof Error ? error.message : "" };
    }
  });
}

/**
 * Long-pole checks dispatched first by `runAllChecksParallel` (Longest
 * Processing Time first): `boundaries` (depcruise, ~13.5s on CI) sat at index
 * 49 of 61, leaving 7 workers idle at the tail after all fast checks finished.
 * Starting these at t=0 overlaps the fast checks inside their window while
 * preserving `REPO_AUDIT_CHECKS` result ordering.
 */
export const PRIORITY_CHECKS = ["boundaries", "prettier"];

/**
 * Same contract as `runAllChecks`, but runs up to `concurrency` checks at
 * once instead of one at a time (#11822: the checks are independent — see
 * this file's top comment — so nothing needs the previous check's process to
 * have exited before the next one starts). Result order always matches
 * `checks` order, regardless of which one finishes first.
 *
 * @param {ReadonlyArray<{ name: string, command: string, args: string[] }>} checks
 * @param {(check: { name: string, command: string, args: string[] }) => Promise<{ ok: boolean, detail?: string }>} runCheckAsync
 * @param {number} concurrency
 * @param {ReadonlyArray<string>} [priorityNames]
 * @returns {Promise<{ name: string, ok: boolean, detail: string, blocked?: true, unverified?: true }[]>}
 */
export async function runAllChecksParallel(
  checks,
  runCheckAsync,
  concurrency = checks.length,
  priorityNames = []
) {
  const results = new Array(checks.length);
  const prioritySet = new Set(priorityNames);
  const dispatchOrder = [];
  for (let i = 0; i < checks.length; i++) {
    if (prioritySet.has(checks[i].name)) dispatchOrder.push(i);
  }
  for (let i = 0; i < checks.length; i++) {
    if (!prioritySet.has(checks[i].name)) dispatchOrder.push(i);
  }

  let next = 0;

  async function worker() {
    while (next < dispatchOrder.length) {
      const i = dispatchOrder[next++];
      const check = checks[i];
      try {
        results[i] = classifyResult(check, await runCheckAsync(check));
      } catch (error) {
        results[i] = {
          name: check.name,
          ok: false,
          detail: error instanceof Error ? error.message : "",
        };
      }
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, checks.length));
  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}

/**
 * @param {ReadonlyArray<{ ok: boolean }>} results
 * @returns {0 | 1}
 */
export function exitCodeFor(results) {
  return results.every((result) => result.ok) ? 0 : 1;
}

/**
 * PASS/FAIL line per check, then a count naming every failure.
 *
 * A BLOCKED check (environmental, e.g. a shallow clone) is listed apart from
 * FAIL so a reader can tell it from a real violation; it is still not a pass.
 * An UNVERIFIED check (it could not reach its subject at all) is listed apart
 * from both and named in the tally, so an otherwise-clean run never claims
 * "N of N checks passed" on a gate that never ran (#9922).
 *
 * @param {ReadonlyArray<{ name: string, ok: boolean, detail: string, blocked?: boolean, unverified?: boolean }>} results
 * @returns {string}
 */
export function formatSummary(results) {
  const label = (result) =>
    result.unverified ? "UNVERIFIED" : result.ok ? "PASS" : result.blocked ? "BLOCKED" : "FAIL";
  const failed = results.filter((result) => !result.ok && !result.blocked);
  const blocked = results.filter((result) => result.blocked);
  const unverified = results.filter((result) => result.unverified);
  const lines = results.map(
    (result) => `  ${label(result)}  ${result.name}${result.detail ? ` (${result.detail})` : ""}`
  );
  const names = (list) => list.map((r) => r.name).join(", ");
  let tally = `${results.length} of ${results.length} checks passed`;
  if (blocked.length === 0 && failed.length > 0) {
    tally = `${failed.length} of ${results.length} checks failed: ${names(failed)}`;
  } else if (blocked.length > 0) {
    const parts = [
      ...(failed.length > 0 ? [`${failed.length} failed (${names(failed)})`] : []),
      `${blocked.length} blocked (${names(blocked)})`,
    ];
    tally = `${failed.length + blocked.length} of ${results.length} checks did not pass: ${parts.join(", ")}`;
  }
  if (unverified.length > 0) {
    const clause = `${unverified.length} unverified (${names(unverified)})`;
    tally =
      failed.length === 0 && blocked.length === 0
        ? `${results.length - unverified.length} of ${results.length} checks verified: ${clause}`
        : `${tally}; ${clause}`;
  }

  return ["repo-audit summary:", ...lines, tally].join("\n");
}

/* c8 ignore start -- CLI entrypoint, exercised by running repo-audit itself */
/**
 * Each check's own stdout/stderr is captured (not inherited) so concurrent
 * checks never interleave mid-line, then flushed as one block once that
 * check exits — same per-check header as the old sequential runner.
 *
 * @param {{ name: string, command: string, args: string[] }} check
 * @returns {Promise<{ ok: boolean, detail?: string }>}
 */
function spawnCheckAsync(check) {
  return new Promise((resolve) => {
    const chunks = [];
    const child = spawn(check.command, check.args, {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => chunks.push(chunk));
    child.on("error", (error) => {
      process.stdout.write(`\n── repo-audit: ${check.name} ──\n`);
      resolve({ ok: false, detail: error.message });
    });
    child.on("close", (code, signal) => {
      process.stdout.write(`\n── repo-audit: ${check.name} ──\n${Buffer.concat(chunks)}`);
      if (signal) return resolve({ ok: false, detail: `killed by ${signal}` });
      resolve(code === 0 ? { ok: true } : { ok: false, detail: `exit ${code}` });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // I/O-bound (process spawn + module load), so oversubscribing past the
  // core count still overlaps usefully; capped well below 37 to avoid
  // thrashing a small runner.
  const concurrency = Math.min(REPO_AUDIT_CHECKS.length, Math.max(4, os.cpus().length * 2));
  const results = await runAllChecksParallel(
    REPO_AUDIT_CHECKS,
    spawnCheckAsync,
    concurrency,
    PRIORITY_CHECKS
  );
  process.stdout.write(`\n${formatSummary(results)}\n`);
  process.exit(exitCodeFor(results));
}
/* c8 ignore stop */
