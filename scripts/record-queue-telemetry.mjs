#!/usr/bin/env node
/**
 * Writes `/implement-queue`'s telemetry rows from a worker's <usage> block
 * (#14145), so no token count is typed by hand.
 *
 * One call per worker. `--issue` lists the batch's issues: the first row holds
 * the usage, the rest hold 0. An unreadable block writes nothing and exits 1;
 * `--usage none` records that there was no block (null, never 0).
 *
 * Usage: node scripts/record-queue-telemetry.mjs --issue 12[,13] --pr 34|none
 *   --tier haiku|sonnet|opus --verdict pass|flag|skipped|error
 *   --claimed-at <ISO 8601> [--labels a,b] --usage '<usage block>'|none
 */

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { appendTelemetryRow } from "./queue-telemetry-store.mjs";

const TIERS = ["haiku", "sonnet", "opus"];
const VERDICTS = ["pass", "flag", "skipped", "error"];
const OPTIONS = ["issue", "pr", "tier", "verdict", "claimed-at", "labels", "usage"];

/** `key: 1`, `<key>1</key>` or `"key": 1`, under any of the given names. */
function readCount(payload, names) {
  const match = new RegExp(`(?:${names})["'>:=\\s]+(\\d+)(?!\\w|[,.]\\d)`, "i").exec(payload);
  return match ? Number(match[1]) : null;
}

/**
 * @param {string} payload the worker's <usage> block, verbatim
 * @returns {{ tokens: number, toolUses: number|null }}
 */
export function parseUsage(payload) {
  const tokens = readCount(payload, "total_tokens|subagent_tokens|totalTokens");
  if (!tokens) {
    throw new Error("no token count above 0 in --usage; pass `--usage none` if there is no block");
  }
  return { tokens, toolUses: readCount(payload, "tool_uses|toolUses") };
}

function required(values, name, isValid) {
  const value = values[name];
  if (value === undefined || !isValid(value)) {
    throw new Error(`--${name} is missing or invalid: ${value}`);
  }
  return value;
}

const isNumberList = (v) => /^\d+(,\d+)*$/.test(v);

function buildRows(argv, now) {
  const options = Object.fromEntries(OPTIONS.map((name) => [name, { type: "string" }]));
  const { values } = parseArgs({ args: argv, options });

  const issues = required(values, "issue", isNumberList).split(",").map(Number);
  const pr = required(values, "pr", (v) => v === "none" || /^\d+$/.test(v));
  const claimedAt = required(values, "claimed-at", (v) => !Number.isNaN(Date.parse(v)));
  const payload = required(values, "usage", () => true);
  const usage = payload === "none" ? { tokens: null, toolUses: null } : parseUsage(payload);

  const shared = {
    labels: (values.labels ?? "").split(",").filter(Boolean),
    model_tier: required(values, "tier", (v) => TIERS.includes(v)),
    duration_ms: now.getTime() - Date.parse(claimedAt),
    pr_number: pr === "none" ? null : Number(pr),
    merged: null,
    ci_first_pass: null,
    rework_cycles: null,
    reviewer_verdict: required(values, "verdict", (v) => VERDICTS.includes(v)),
    claimed_at: claimedAt,
    merged_at: null,
    cost_usd: null,
  };

  return issues.map((issue, index) => ({
    issue_number: issue,
    ...shared,
    subagent_tokens: index === 0 ? usage.tokens : 0,
    tool_uses: index === 0 ? usage.toolUses : 0,
  }));
}

/**
 * Validates every argument before the first write.
 *
 * @param {string[]} argv
 * @param {{ root?: string, now?: Date }} [opts]
 * @returns {Array<{ issue: number, written: boolean, reason?: string }>}
 */
export function recordQueueTelemetry(argv, { now = new Date(), ...io } = {}) {
  return buildRows(argv, now).map((row) => ({
    issue: row.issue_number,
    ...appendTelemetryRow(row, io),
  }));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    for (const { issue, written, reason } of recordQueueTelemetry(process.argv.slice(2))) {
      const note = reason ? ` (${reason})` : "";
      process.stdout.write(`#${issue}: ${written ? "written" : "not written"}${note}\n`);
    }
  } catch (err) {
    console.error(`record-queue-telemetry: ${err.message}`);
    process.exit(1);
  }
}
