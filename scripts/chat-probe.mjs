#!/usr/bin/env node
/**
 * Thin I/O runner for the daily live chat probe (#9481). All decisions
 * live in `scripts/lib/chat-probe.mjs`.
 *
 * Usage: node scripts/chat-probe.mjs <out-dir>
 * Env:   CHAT_PROBE_TOKEN (Auth0 access token), CHAT_PROBE_VENUE_ID,
 *        CHAT_PROBE_TIME_ZONE (default America/Los_Angeles),
 *        CHAT_PROBE_URL (the full chat endpoint), CHAT_PROBE_RUN_URL.
 *
 * Writes <out-dir>/report.json and, when something failed, issue.json plus
 * issue-body.md for `scripts/lib/file-issue-cli.mjs`. Exit 0 = clean or
 * skipped (no available table), 1 = failing replies found, 2 = the probe
 * itself could not run.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEPLOY_COST_CEILING_USD,
  DEPLOY_PROMPTS,
  F36_COST_CEILING_USD,
  F36_PROMPTS,
  NoAvailableTableError,
  buildIssue,
  createCostGuard,
  formatDiagnostics,
  parseNdjson,
  resolveVenueId,
  runProbe,
} from "./lib/chat-probe.mjs";

const REQUEST_TIMEOUT_MS = 90_000;

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main() {
  const outDir = process.argv[2];
  if (!outDir) throw new Error("usage: chat-probe.mjs <out-dir>");
  mkdirSync(outDir, { recursive: true });

  const token = requireEnv("CHAT_PROBE_TOKEN");
  // The full chat endpoint comes from the workflow, so this script carries no route literal.
  const chatUrl = requireEnv("CHAT_PROBE_URL");
  const apiOrigin = new URL(chatUrl).origin;

  const listVenues = async () => {
    const response = await fetch(`${apiOrigin}/api/v1/venues?limit=25`, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`failed to list venues for the E2E user: HTTP ${response.status}`);
    }
    const body = await response.json();
    return body.data ?? [];
  };
  const listTables = async (candidateVenueId) => {
    // Matches the agent's own get_table_status/update_table_status query so we
    // never pick a venue whose only AVAILABLE table is on an archived plan.
    const params = new URLSearchParams({
      venueId: candidateVenueId,
      activeOnly: "true",
      limit: "100",
    });
    const response = await fetch(`${apiOrigin}/api/v1/tables?${params}`, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(
        `failed to list tables for venue ${candidateVenueId}: HTTP ${response.status}`
      );
    }
    const body = await response.json();
    return body.data ?? [];
  };

  let venueId;
  try {
    venueId = await resolveVenueId({
      configuredVenueId: process.env.CHAT_PROBE_VENUE_ID || "",
      listVenues,
      listTables,
    });
  } catch (err) {
    if (err instanceof NoAvailableTableError) {
      const skippedReport = {
        status: "skipped",
        reason: "no-available-table",
        message: err.message,
        venuesChecked: err.venuesChecked,
        results: [],
        skipped: 0,
        spentUsd: 0,
      };
      writeFileSync(join(outDir, "report.json"), JSON.stringify(skippedReport, null, 2));
      process.stdout.write(`::notice::chat probe skipped: ${err.message}\n`);
      return;
    }
    throw err;
  }
  const context = {
    venueId,
    timeZone: process.env.CHAT_PROBE_TIME_ZONE || "America/Los_Angeles",
  };

  // workflow_dispatch `set: f36` sends the F36 verification prompts (#9470)
  // instead of the daily set, under its own, explicitly raised, cost ceiling.
  // `CHAT_PROBE_SET=deploy` (chat-path-deploy-probe.yml, #11917) sends the
  // small per-deploy set instead, under its own, smaller ceiling.
  const isF36Set = process.env.CHAT_PROBE_SET === "f36";
  const isDeploySet = process.env.CHAT_PROBE_SET === "deploy";
  const prompts = isF36Set ? F36_PROMPTS : isDeploySet ? DEPLOY_PROMPTS : undefined;
  const guard = isF36Set
    ? createCostGuard({ ceilingUsd: F36_COST_CEILING_USD })
    : isDeploySet
      ? createCostGuard({ ceilingUsd: DEPLOY_COST_CEILING_USD })
      : undefined;

  const send = async (body) => {
    const response = await fetch(chatUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return { status: response.status, events: parseNdjson(await response.text()) };
  };

  const report = await runProbe({ send, context, guard, prompts });
  writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));

  const issue = buildIssue(report.results, {
    runUrl: process.env.CHAT_PROBE_RUN_URL || "(local run)",
  });
  const verdicts = report.results.map((r) => `${r.verdict} ${r.id}`).join("\n");
  process.stdout.write(`${verdicts}\nestimated spend: $${report.spentUsd.toFixed(3)}\n`);
  const diagnostics = report.results.map(formatDiagnostics).filter(Boolean);
  if (diagnostics.length > 0) process.stdout.write(`${diagnostics.join("\n")}\n`);

  if (issue) {
    writeFileSync(join(outDir, "issue.json"), JSON.stringify({ title: issue.title }));
    writeFileSync(join(outDir, "issue-body.md"), issue.body);
    process.stdout.write(`::error::chat probe found failures (${issue.title})\n`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  process.stderr.write(`chat-probe: ${err.message}\n`);
  process.exit(2);
});
