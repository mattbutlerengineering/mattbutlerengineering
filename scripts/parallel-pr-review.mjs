#!/usr/bin/env node

/**
 * parallel-pr-review.mjs — pre-flight decision, verdict parser, and comment
 * poster for `.github/workflows/parallel-pr-review.yml`.
 *
 * Runs read-only PR reviews in parallel with CI under a distinct bot identity
 * (`github-actions[bot]`), so cloud routines never self-review and clean PRs
 * finish review before `CI Gate` completes. Guardrail/gate paths always skip
 * and wait for human review.
 *
 * Usage:
 *   node scripts/parallel-pr-review.mjs decide --pr <N>
 *   node scripts/parallel-pr-review.mjs post --pr <N> --sha <headSha> (--fast-path | --verdict-file <path>)
 */

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GATE_PATH_MATCHERS, isFastPathDiff, NEEDS_REVIEW_LABEL } from "./fast-path-decision.mjs";
import {
  isTrustedVerdictAuthor,
  MIN_SCORE,
  parseVerdict,
  REVIEWED_LABEL,
} from "./reviewed-merge.mjs";
import { findReviewVerdict } from "./lib/merge-review-evidence.mjs";

const AUTOMATION_MARKER = "<!-- mbe-automation -->";

const EXTRA_GUARDRAIL_PREFIXES = [".github/", ".claude/", "docs/routines/"];
const EXTRA_GUARDRAIL_EXACT = new Set([
  "CLAUDE.md",
  "AGENTS.md",
  "scripts/reviewed-merge.mjs",
  "scripts/merge-guard.mjs",
  "scripts/parallel-pr-review.mjs",
  "scripts/lib/merge-review-evidence.mjs",
]);

const SKIPPED_BRANCH_PREFIXES = ["changeset-release/", "ui-quality/ledger", "metrics/"];
const SKIPPED_AUTHORS = new Set(["dependabot[bot]", "renovate[bot]"]);

/** True when a file touches a human-gated architecture, workflow, hook, or merge-policy path. */
export function isGuardrailPath(file) {
  if (GATE_PATH_MATCHERS.some((g) => g.matches(file))) return true;
  if (EXTRA_GUARDRAIL_EXACT.has(file)) return true;
  return EXTRA_GUARDRAIL_PREFIXES.some((prefix) => file.startsWith(prefix));
}

function hasExistingTrustedVerdict(comments, headSha) {
  if (findReviewVerdict(comments, headSha) !== null) return true;
  return comments.some((c) => {
    if (!isTrustedVerdictAuthor(c)) return false;
    const parsed = parseVerdict(c.body);
    return parsed !== null && parsed.sha === headSha;
  });
}

/**
 * Pure pre-flight decision for whether parallel-pr-review should skip, fast-path,
 * or invoke the read-only LLM reviewer.
 *
 * @param {{
 *   pr: { number: number, state: string, draft: boolean, headSha: string, headRefName?: string, author?: string, labels?: string[] },
 *   files: readonly string[],
 *   comments: Array<{ body: string, author_association: string, created_at: string, user?: { login?: string } }>,
 *   fastPath: boolean,
 * }} input
 * @returns {{ action: "skip"|"fast-path"|"review", reason: string }}
 */
export function decideParallelReview({ pr, files, comments, fastPath }) {
  if (pr.state !== "open") return { action: "skip", reason: "PR is not open" };
  if (pr.draft) return { action: "skip", reason: "PR is a draft" };
  const labels = pr.labels ?? [];
  if (labels.includes(NEEDS_REVIEW_LABEL)) {
    return { action: "skip", reason: "PR carries `needs-review` hold" };
  }
  const ref = pr.headRefName ?? "";
  if (
    SKIPPED_AUTHORS.has(pr.author ?? "") ||
    SKIPPED_BRANCH_PREFIXES.some((p) => ref.startsWith(p))
  ) {
    return { action: "skip", reason: `bookkeeping/bot PR (${pr.author ?? ref})` };
  }
  if (hasExistingTrustedVerdict(comments, pr.headSha)) {
    return {
      action: "skip",
      reason: `current head ${pr.headSha.slice(0, 7)} already has a verdict`,
    };
  }
  const guardrail = files.find((f) => isGuardrailPath(f));
  if (guardrail) {
    return { action: "skip", reason: `guardrail path requires human review: ${guardrail}` };
  }
  if (fastPath) {
    return { action: "fast-path", reason: "low-risk fast-path diff (no LLM review needed)" };
  }
  return { action: "review", reason: "eligible for parallel read-only review" };
}

function tryParseJsonObject(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (err) {
    return err instanceof SyntaxError ? null : null;
  }
}

/**
 * Pure, fail-closed parser for the reviewer model's JSON verdict.
 *
 * @param {string} rawOutput
 * @returns {{ ok: boolean, decision: "pass"|"flag", score: number, summary: string }}
 */
export function parseModelVerdict(rawOutput) {
  const text = String(rawOutput ?? "").trim();
  const candidates = [];

  for (const match of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    candidates.push(match[1].trim());
  }
  candidates.push(text);
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }

  for (let i = candidates.length - 1; i >= 0; i--) {
    const obj = tryParseJsonObject(candidates[i]);
    if (!obj) continue;
    const rawDecision = String(obj.decision ?? "").toLowerCase();
    const score = Number(obj.score);
    const summary = typeof obj.summary === "string" ? obj.summary.trim() : "";
    if (
      (rawDecision === "pass" || rawDecision === "flag") &&
      Number.isInteger(score) &&
      score >= 0 &&
      score <= 10 &&
      summary.length > 0
    ) {
      const decision = score < MIN_SCORE ? "flag" : rawDecision;
      return { ok: true, decision, score, summary };
    }
  }

  return {
    ok: false,
    decision: "flag",
    score: 0,
    summary: "Automated reviewer produced no parseable verdict; held for manual review.",
  };
}

/**
 * Formats the PR comment parsed by `reviewed-merge.mjs` and `merge-guard.mjs`.
 * Always puts `<!-- mbe-automation -->` on its own last line.
 *
 * @param {{ headSha: string, verdict: { fastPath?: boolean, decision?: "pass"|"flag", score?: number, summary?: string } }} input
 */
export function formatVerdictComment({ headSha, verdict }) {
  if (verdict.fastPath) {
    return [
      `reviewed-merge: ${headSha} PASS fast-path`,
      "",
      "Fast-path eligible diff; no LLM review required.",
      "",
      AUTOMATION_MARKER,
    ].join("\n");
  }

  const score = Number.isInteger(verdict.score) ? verdict.score : 0;
  const summary = (verdict.summary ?? "").trim() || "No summary provided.";

  if (verdict.decision === "pass" && score >= MIN_SCORE) {
    return [`reviewed-merge: ${headSha} PASS ${score}/10`, "", summary, "", AUTOMATION_MARKER].join(
      "\n"
    );
  }

  return [
    `reviewer-verdict: flag (score ${score}, threshold ${MIN_SCORE}) at ${headSha}`,
    "",
    summary,
    "",
    AUTOMATION_MARKER,
  ].join("\n");
}

function ghJson(args) {
  return JSON.parse(
    execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  );
}

function readFlag(argv, name) {
  const i = argv.indexOf(name);
  return i !== -1 ? argv[i + 1] : null;
}

async function main(argv) {
  const cmd = argv[0];
  const prNum = Number(readFlag(argv, "--pr"));
  if (!Number.isInteger(prNum) || prNum <= 0) {
    process.stderr.write("usage: parallel-pr-review.mjs <decide|post> --pr <N> ...\n");
    return 2;
  }
  const repo = process.env.GITHUB_REPOSITORY ?? "mattbutlerengineering/mattbutlerengineering";

  if (cmd === "decide") {
    const rawPr = ghJson([`repos/${repo}/pulls/${prNum}`]);
    const files = ghJson([
      "--paginate",
      "--slurp",
      `repos/${repo}/pulls/${prNum}/files?per_page=100`,
    ])
      .flat()
      .map((f) => f.filename);
    const comments = ghJson([
      "--paginate",
      "--slurp",
      `repos/${repo}/issues/${prNum}/comments?per_page=100`,
    ]).flat();
    const labels = (rawPr.labels ?? []).map((l) => l.name);
    const fastPath = await isFastPathDiff(files, labels);
    const decision = decideParallelReview({
      pr: {
        number: prNum,
        state: rawPr.state,
        draft: Boolean(rawPr.draft),
        headSha: rawPr.head.sha,
        headRefName: rawPr.head.ref,
        author: rawPr.user?.login,
        labels,
      },
      files,
      comments,
      fastPath,
    });
    process.stdout.write(`${JSON.stringify({ ...decision, headSha: rawPr.head.sha })}\n`);
    return 0;
  }

  if (cmd === "post") {
    const headSha = readFlag(argv, "--sha");
    if (!headSha || !/^[0-9a-f]{40}$/.test(headSha)) {
      process.stderr.write("--sha must be a 40-character commit SHA\n");
      return 2;
    }
    const isFast = argv.includes("--fast-path");
    let verdict;
    if (isFast) {
      verdict = { fastPath: true };
    } else {
      const verdictFile = readFlag(argv, "--verdict-file");
      const raw = verdictFile ? readFileSync(verdictFile, "utf8") : "";
      verdict = parseModelVerdict(raw);
    }

    const body = formatVerdictComment({ headSha, verdict });
    execFileSync(
      "gh",
      ["api", "-X", "POST", `repos/${repo}/issues/${prNum}/comments`, "-f", `body=${body}`],
      {
        stdio: "inherit",
      }
    );

    const shouldLabelReviewed =
      verdict.fastPath === true || (verdict.decision === "pass" && verdict.score >= MIN_SCORE);
    if (shouldLabelReviewed) {
      execFileSync(
        "gh",
        [
          "api",
          "-X",
          "POST",
          `repos/${repo}/issues/${prNum}/labels`,
          "-f",
          `labels[]=${REVIEWED_LABEL}`,
        ],
        { stdio: "inherit" }
      );
    }
    return 0;
  }

  process.stderr.write(`unknown subcommand: ${cmd}\n`);
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
