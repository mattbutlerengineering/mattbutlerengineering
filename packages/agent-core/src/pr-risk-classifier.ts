/**
 * PR risk classifier — identifies PRs that are safe to auto-merge as soon as
 * CI passes, without waiting for the next implement-queue iteration.
 *
 * A PR is "low-risk" when every changed file matches `isLowRiskFile` in
 * `./file-classifier.ts` — that predicate is the single source of truth for
 * the allowlisted categories (tests, docs, config, dependency manifests,
 * metrics telemetry). Consult it directly rather than duplicating its globs
 * here or elsewhere; that duplication is what let `metrics/**` silently fall
 * outside the fast path (see #3887).
 */

import { isLowRiskFile } from "./file-classifier.js";

/**
 * Returns `true` when every file in `files` is considered low-risk and the PR
 * can be auto-merged immediately once CI passes.
 *
 * Returns `false` for an empty file list — a PR with no changed files is
 * unusual and should not be auto-merged without human review.
 */
export function isLowRiskPR(files: readonly string[]): boolean {
  if (files.length === 0) {
    return false;
  }

  return files.every((file) => isLowRiskFile(file));
}

// ── Diff-matched specialized reviewers ───────────────────────────────────────

/**
 * Maps a changed-file predicate to the specialized review agent that should
 * inspect a PR touching those files. Each reviewer catches a class of semantic
 * regression that CI (lint/typecheck/test) cannot. Order here is the order
 * `reviewersForDiff` returns them in — keep it intentional.
 */
const DIFF_REVIEWERS: ReadonlyArray<{ name: string; matches: (file: string) => boolean }> = [
  {
    // Blind patch-only security pass (#12932, AgentTrickster arXiv:2612.26660):
    // runs FIRST and independently of criteria-aware reviewers, receiving ONLY
    // diff + changedFiles (never issue body, taskDescription, acceptanceCriteria,
    // or commitMessage) so plausible narratives cannot mask induced server-side
    // JS/TS vulnerabilities. Excludes tests, fixtures, and generated clients.
    name: "patch-only-security-reviewer",
    matches: (f) =>
      (/^services\/[^/]+\/src\//.test(f) || /^infrastructure\/worker\//.test(f)) &&
      /\.[cm]?[tj]sx?$/.test(f) &&
      !/\.(test|spec)\.[cm]?[tj]sx?$/.test(f) &&
      !/(?:^|\/)__(?:tests|fixtures)__\//.test(f) &&
      !f.includes("/generated/") &&
      !f.endsWith(".generated.js"),
  },
  {
    // Prisma schema or migration SQL — destructive/semantic migration review.
    name: "migration-reviewer",
    matches: (f) => /\.prisma$/.test(f) || /(?:^|\/)migrations?\/.*\.sql$/i.test(f),
  },
  {
    // Server code and the edge router — most governed by active ADRs
    // (RFC-7807 errors, api-versioning, auth). Excludes tests.
    name: "adr-compliance-reviewer",
    matches: (f) =>
      (/^services\/[^/]+\/src\//.test(f) || /^infrastructure\/worker\/src\//.test(f)) &&
      !/\.(test|spec)\.[tj]sx?$/.test(f),
  },
  {
    // Rialto component or component-test changes — prop-drift between a
    // component's *Props interface and its tests.
    name: "rialto-prop-drift-detector",
    matches: (f) =>
      f.startsWith("packages/rialto/src/components/") ||
      f.startsWith("packages/rialto/src/test/") ||
      /^packages\/rialto\/src\/.*\.(test|spec)\.tsx$/.test(f),
  },
  {
    // Playwright E2E specs and their support modules — strict-mode selector
    // collisions, volatile-text locators, stateful-mock gaps. Not just
    // *.spec.ts: a support module like api-mocks.ts or fixtures.ts can carry
    // the same class of bug (see #3896's blocking finding on api-mocks.ts).
    name: "e2e-selector-drift-reviewer",
    matches: (f) => /^apps\/[^/]+\/e2e\//.test(f),
  },
  {
    // Dependency manifests — version-bump safety across the monorepo.
    name: "dependency-update-reviewer",
    matches: (f) =>
      f === "package.json" ||
      f.endsWith("/package.json") ||
      f === "pnpm-lock.yaml" ||
      f === "pnpm-workspace.yaml",
  },
  {
    // Payment, webhook, deposit, and Stripe-touching files — catches missing
    // webhook signature verification, dropped idempotency keys, float/integer
    // money handling, and broken refund/deposit/charge state transitions that
    // CI regex and schema checks cannot surface.
    name: "stripe-flow-reviewer",
    matches: (f) =>
      /(?:^|\/)(?:payment|payments|webhook|webhooks|deposit|deposits|stripe|charge|charges|refund|refunds)[^/]*\.[tj]sx?$/.test(
        f
      ),
  },
  {
    // Generated artifacts (llms.txt context bundles, generated zod schemas,
    // dependency graph) and the pack generator that emits them. These drift
    // non-deterministically across platforms (locale-sensitive sorts) or go
    // stale relative to their source — a class of Integrity failure CI only
    // catches after push. See the byte-order-comparator fix for the root cause.
    name: "generated-artifact-determinism-reviewer",
    matches: (f) =>
      f === "tools/cli/src/commands/pack.ts" ||
      f === "llms.txt" ||
      f === "llms-full.txt" ||
      f.endsWith("/llms.txt") ||
      f.endsWith("/llms-full.txt") ||
      f.endsWith("/generated-schemas.ts") ||
      f === "infrastructure/worker/dep-graph.json" ||
      f === "docs/architecture/dependency-graph.md",
  },
];

/**
 * Returns the specialized review agents whose trigger matches at least one
 * changed file, de-duplicated and in a stable order. Most PRs match zero or
 * one reviewer. Used by implement-queue to gate a PR before the merge train.
 */
export function reviewersForDiff(files: readonly string[]): string[] {
  return DIFF_REVIEWERS.filter((r) => files.some((f) => r.matches(f))).map((r) => r.name);
}

/**
 * Every reviewer name registered in `DIFF_REVIEWERS`, as a runtime source of
 * truth. Exported for the `.claude/agents/*.md` coverage test — every
 * reviewer-type agent file must either appear here or be on that test's
 * explicit allowlist (see #3916).
 */
export const DIFF_REVIEWER_NAMES: readonly string[] = DIFF_REVIEWERS.map((r) => r.name);

/**
 * Returns `true` only when a PR qualifies for implement-queue's low-risk
 * fast path (skip review, enqueue immediately). `isLowRiskPR` and
 * `reviewersForDiff` are independent functions over the same file list and
 * can both fire on the same diff — e.g. a pure dependency bump (every file
 * matches `isLowRiskFile`) that also matches `dependency-update-reviewer`.
 * The fast path must never enqueue a PR whose own specialist gate matched a
 * reviewer; the specialist wins. See #4063. A changed gate path (`GATE_PATHS`)
 * also disqualifies: those PRs always hold for a human merge (ADR-0087).
 */
export function qualifiesForLowRiskFastPath(files: readonly string[]): boolean {
  return isLowRiskPR(files) && reviewersForDiff(files).length === 0 && !files.some(matchesGatePath);
}

/**
 * Paths whose changes always hold a PR for a human merge (ADR-0087): ADRs,
 * design docs, PRDs and architecture docs. Single source of the list —
 * prose in the queue profile and skills points here instead of restating it.
 */
export const GATE_PATHS: readonly {
  readonly pattern: string;
  readonly matches: (f: string) => boolean;
}[] = [
  { pattern: "docs/adr/**", matches: (f) => f.startsWith("docs/adr/") },
  { pattern: "docs/design/**", matches: (f) => f.startsWith("docs/design/") },
  { pattern: "**/prd.md", matches: (f) => f === "prd.md" || f.endsWith("/prd.md") },
  {
    pattern: "**/architecture.md",
    matches: (f) => f === "architecture.md" || f.endsWith("/architecture.md"),
  },
];

/** True when `file` matches any entry in `GATE_PATHS`. */
export function matchesGatePath(file: string): boolean {
  return GATE_PATHS.some((g) => g.matches(file));
}
