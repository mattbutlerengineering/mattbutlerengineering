#!/usr/bin/env node
/**
 * Per-release Langfuse quality signal (#11917, Owner's "option 3",
 * 2026-12-13): fetches the last WINDOW_HOURS of tool-error and thumbs-down
 * scores, computes the rate per `scripts/lib/langfuse-release-rate.mjs`, and
 * — only on a breach — files one issue per bad turn through the existing
 * langfuse-triage dedup/issue-filing logic (`scripts/langfuse-triage.mjs`'s
 * `selectBadTurns`/`decideLangfuseDedup`/`buildBadTurnIssue`,
 * `scripts/lib/file-issue-cli.mjs`'s `createRealDeps`). No duplicate dedup or
 * filing logic lives here.
 *
 * No model call, no chat-endpoint spend: this reads Langfuse's own scores API
 * and GitHub's issue API, so it never touches GEN_DAILY_CEILING_USD.
 *
 * Env: LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY (required; a missing
 * credential is a visible skip, never a failure), LANGFUSE_BASE_URL
 * (optional, EU cloud default), GH_TOKEN (required to dedup/file),
 * LANGFUSE_TOOL_ERROR_RATE_LIMIT / LANGFUSE_THUMBS_DOWN_RATE_LIMIT (optional
 * overrides of the defaults in lib/langfuse-release-rate.mjs), LANGFUSE_RELEASE_ROUTE
 * (the route named in a filed issue's body; set by the workflow, never
 * hardcoded here — see ADR-008-style route-constant convention).
 *
 * Exit 0 always on a clean run, whether or not it breached or filed — this is
 * a signal feed, not a release gate; `chat-path-deploy-probe.yml` is the
 * workflow that fails a deploy.
 */
import { execFileSync } from "node:child_process";
import { buildBadTurnIssue, decideLangfuseDedup, selectBadTurns } from "./langfuse-triage.mjs";
import { computeReleaseQualitySignal } from "./lib/langfuse-release-rate.mjs";
import { createRealDeps } from "./lib/file-issue-cli.mjs";

/** Trailing window read every run; there is no per-release boundary tracked today. */
const WINDOW_HOURS = 24;
/** Skip's own cap (langfuse-triage SKILL.md step 2): never more than 3 issues a run. */
const MAX_ISSUES_PER_RUN = 3;
/** Set by the workflow; never a literal route string in this file. */
const ROUTE = process.env.LANGFUSE_RELEASE_ROUTE || "(unset)";
const SEARCH_LABEL = "langfuse";

function envFloat(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

async function fetchScores({ baseUrl, publicKey, secretKey, name, fromTimestamp }) {
  const url = new URL("/api/public/v2/scores", baseUrl);
  url.searchParams.set("name", name);
  url.searchParams.set("fromTimestamp", fromTimestamp);
  const auth = Buffer.from(`${publicKey}:${secretKey}`).toString("base64");
  const response = await fetch(url, {
    headers: { authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`Langfuse scores API error for "${name}": HTTP ${response.status}`);
  }
  const body = await response.json();
  return (body.data ?? []).map((s) => ({ traceId: s.traceId, name: s.name, value: s.value }));
}

/** Every `langfuse`-labeled issue in any state, with the body text dedup needs. */
function fetchExistingLangfuseIssues() {
  try {
    const raw = execFileSync(
      "gh",
      [
        "issue",
        "list",
        "--label",
        SEARCH_LABEL,
        "--state",
        "all",
        "--json",
        "number,state,body",
        "--limit",
        "100",
      ],
      { encoding: "utf-8", timeout: 30_000 }
    );
    return JSON.parse(raw);
  } catch (err) {
    process.stderr.write(`[langfuse-release-gate] issue search failed: ${err.message}\n`);
    return null;
  }
}

async function main() {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;
  if (!publicKey || !secretKey) {
    process.stdout.write(
      "::notice::Langfuse release gate skipped: LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY not set.\n"
    );
    return;
  }
  const baseUrl = process.env.LANGFUSE_BASE_URL || "https://cloud.langfuse.com";
  const fromTimestamp = new Date(Date.now() - WINDOW_HOURS * 60 * 60 * 1000).toISOString();

  const [toolErrorScores, feedbackScores] = await Promise.all([
    fetchScores({ baseUrl, publicKey, secretKey, name: "tool-error", fromTimestamp }),
    fetchScores({ baseUrl, publicKey, secretKey, name: "user-feedback", fromTimestamp }),
  ]);
  const scores = [...toolErrorScores, ...feedbackScores];

  const limits = {
    toolErrorRateLimit: envFloat("LANGFUSE_TOOL_ERROR_RATE_LIMIT", undefined),
    thumbsDownRateLimit: envFloat("LANGFUSE_THUMBS_DOWN_RATE_LIMIT", undefined),
  };
  const signal = computeReleaseQualitySignal(
    scores,
    Object.fromEntries(Object.entries(limits).filter(([, v]) => v !== undefined))
  );

  // Structured line for sensor-report.mjs / learning-loop consumption
  // (same convention as post-deploy-check.yml's verification log).
  process.stdout.write(
    `${JSON.stringify({ event: "langfuse_release_quality", timestamp: new Date().toISOString(), windowHours: WINDOW_HOURS, ...signal })}\n`
  );

  if (!signal.breached) {
    process.stdout.write("Langfuse release quality signal: within limits, filing nothing.\n");
    return;
  }

  const badTurns = selectBadTurns(scores).slice(0, MAX_ISSUES_PER_RUN);
  const existingIssues = fetchExistingLangfuseIssues();
  const deps = createRealDeps();
  const scoreTimestamp = new Date().toISOString();

  for (const badTurn of badTurns) {
    const decision = decideLangfuseDedup(badTurn.traceId, existingIssues);
    if (decision.action !== "file") {
      process.stdout.write(`skip ${badTurn.traceId}: ${decision.reason}\n`);
      continue;
    }
    const { title, body } = buildBadTurnIssue(badTurn, {
      route: ROUTE,
      scoreTimestamp,
      langfuseBaseUrl: baseUrl,
    });
    const issueNumber = deps.createIssue(title, body, ["bug", SEARCH_LABEL]);
    process.stdout.write(`filed #${issueNumber} for ${badTurn.traceId}\n`);
  }
}

main().catch((err) => {
  process.stderr.write(`langfuse-release-gate: ${err.message}\n`);
  process.exit(1);
});
