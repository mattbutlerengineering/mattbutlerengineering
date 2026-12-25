import { readFileSync, existsSync } from "node:fs";
import { execFileSync as _execFileSync } from "node:child_process";
import { AUDIT_FRESHNESS_CRITERION } from "./audit-freshness.js";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { resolveDataFile } from "../../../scripts/metrics-store.mjs";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function loadJsonl(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return readFileSync(filePath, "utf-8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return null;
  }
}

function hasRecentEntries(entries, maxAgeMs) {
  if (!entries || entries.length === 0) return false;
  const cutoff = Date.now() - maxAgeMs;
  return entries.some((e) => {
    const ts = e.timestamp ?? e.date;
    return ts && new Date(ts).getTime() >= cutoff;
  });
}

export function checkThresholdTuning(root) {
  const entries = loadJsonl(resolveDataFile("threshold-changes.jsonl", { root }));
  if (!entries) return { passed: false, evidence: "metrics/threshold-changes.jsonl not found" };
  if (!hasRecentEntries(entries, THIRTY_DAYS_MS)) {
    return { passed: false, evidence: `${entries.length} entries but none in last 30 days` };
  }
  const recent = entries.filter(
    (e) => new Date(e.date ?? e.timestamp).getTime() >= Date.now() - THIRTY_DAYS_MS
  );
  return { passed: true, evidence: `${recent.length} threshold adjustment(s) in last 30 days` };
}

export function checkInstructionEvolution(root) {
  const entries = loadJsonl(resolveDataFile("instruction-changes.jsonl", { root }));
  if (!entries) return { passed: false, evidence: "metrics/instruction-changes.jsonl not found" };
  if (!hasRecentEntries(entries, THIRTY_DAYS_MS)) {
    return { passed: false, evidence: `${entries.length} entries but none in last 30 days` };
  }
  const recent = entries.filter(
    (e) => new Date(e.date ?? e.timestamp).getTime() >= Date.now() - THIRTY_DAYS_MS
  );
  return { passed: true, evidence: `${recent.length} instruction change(s) in last 30 days` };
}

export function checkProcessMetrics(root) {
  const entries = loadJsonl(resolveDataFile("process-metrics.jsonl", { root }));
  if (!entries) return { passed: false, evidence: "metrics/process-metrics.jsonl not found" };
  if (!hasRecentEntries(entries, SEVEN_DAYS_MS)) {
    return { passed: false, evidence: `${entries.length} entries but none in last 7 days` };
  }
  return { passed: true, evidence: `process metrics collected within last 7 days` };
}

export function checkFpRate(root) {
  const entries = loadJsonl(resolveDataFile("process-metrics.jsonl", { root }));
  if (!entries || entries.length === 0) {
    return { passed: false, evidence: "no process metrics available" };
  }
  const latest = entries.findLast((entry) => Object.hasOwn(entry, "fp_rate"));
  if (!latest || latest.fp_rate === null) {
    return { passed: false, evidence: "latest FP rate is null" };
  }
  const timestamp = Date.parse(latest.timestamp ?? latest.date);
  const now = Date.now();
  if (!Number.isFinite(timestamp) || timestamp < now - SEVEN_DAYS_MS || timestamp > now) {
    return { passed: false, evidence: "latest FP rate is not a fresh measurement" };
  }
  if (!Number.isFinite(latest.fp_rate) || latest.fp_rate < 0 || latest.fp_rate > 100) {
    return { passed: false, evidence: "latest FP rate is invalid" };
  }
  if (latest.fp_rate >= 30) {
    return { passed: false, evidence: `FP rate ${latest.fp_rate}% >= 30% threshold` };
  }
  return { passed: true, evidence: `FP rate ${latest.fp_rate}% < 30%` };
}

/**
 * Check whether any improvement-labeled issues or PRs were closed/merged in the last 30 days.
 *
 * Checks both `gh issue list` and `gh pr list` for items with the `improvement` label
 * closed within the past 30 days. Uses the `gh` CLI; accepts an injectable execFileSyncFn for testing.
 *
 * @param {string} _root - repo root (unused; gh resolves repo from git remote)
 * @param {{ execFileSyncFn?: Function }} [opts]
 * @returns {{ passed: boolean, evidence: string }}
 */
export function checkProductImprovements(_root, opts = {}) {
  const fn = opts.execFileSyncFn ?? _execFileSync;
  const cutoff = Date.now() - THIRTY_DAYS_MS;

  function queryRecent(subcommand) {
    try {
      const raw = fn(
        "gh",
        [
          subcommand,
          "list",
          "--label",
          "improvement",
          "--state",
          "closed",
          "--json",
          "number,closedAt",
          "--limit",
          "50",
        ],
        { encoding: "utf-8", timeout: 15_000, stdio: ["pipe", "pipe", "pipe"] }
      );
      const items = JSON.parse(raw);
      if (!Array.isArray(items)) return { items: [], recent: [] };
      const recent = items.filter(
        (item) => item.closedAt && new Date(item.closedAt).getTime() >= cutoff
      );
      return { items, recent };
    } catch {
      return null; // CLI unavailable
    }
  }

  const issueResult = queryRecent("issue");
  const prResult = queryRecent("pr");

  // Both queries threw — gh is unavailable
  if (issueResult === null && prResult === null) {
    return { passed: false, evidence: "gh CLI unavailable or error querying improvement issues" };
  }

  const totalItems =
    (issueResult ? issueResult.items.length : 0) + (prResult ? prResult.items.length : 0);
  const recentItems =
    (issueResult ? issueResult.recent.length : 0) + (prResult ? prResult.recent.length : 0);

  if (totalItems === 0) {
    return { passed: false, evidence: "no improvement-labeled issues found" };
  }
  if (recentItems === 0) {
    return {
      passed: false,
      evidence: `${totalItems} improvement issue(s) found but none in last 30 days`,
    };
  }
  return {
    passed: true,
    evidence: `${recentItems} improvement issue(s) closed in last 30 days`,
  };
}

export const META_CRITERIA = [
  {
    id: "meta:threshold-tuning",
    source: "meta",
    level: 6,
    category: "self-improvement",
    name: "Threshold self-tuning",
    description: "System adjusted its own QA thresholds based on observed outcomes in last 30 days",
    scannable: false,
    // Was `type: "active"` (#5851): isWorkflowActive shelled out to `gh run
    // list --workflow=metrics/threshold-changes.jsonl`, a file, not a
    // workflow — permanently "could not find any workflows" → unverifiable.
    detection: { type: "check", pattern: "metrics/threshold-changes.jsonl" },
    check: checkThresholdTuning,
  },
  {
    id: "meta:instruction-evolution",
    source: "meta",
    level: 6,
    category: "self-improvement",
    name: "Instruction evolution",
    description: "System updated its own instructions from learned patterns in last 30 days",
    scannable: false,
    detection: { type: "check", pattern: "metrics/instruction-changes.jsonl" },
    check: checkInstructionEvolution,
  },
  {
    id: "meta:process-metrics",
    source: "meta",
    level: 6,
    category: "self-improvement",
    name: "Process metrics tracked",
    description: "Operational metrics (FP rate, cost, time-to-fix) collected within last 7 days",
    scannable: false,
    detection: { type: "check", pattern: "metrics/process-metrics.jsonl" },
    check: checkProcessMetrics,
  },
  {
    id: "meta:fp-rate-healthy",
    source: "meta",
    level: 6,
    category: "self-improvement",
    name: "False positive rate healthy",
    description: "Latest false positive rate below 30%",
    scannable: false,
    detection: { type: "check", pattern: "metrics/process-metrics.jsonl" },
    check: checkFpRate,
  },
  {
    id: "meta:product-improvements",
    source: "meta",
    level: 6,
    category: "self-improvement",
    name: "Proactive product improvements shipped",
    description: "At least one improvement-labeled issue merged in last 30 days",
    scannable: false,
    // Already routed through check() pre-#5853 via a `github:` prefix hack in
    // detection.js/evaluate.js; now uses the general `check` type instead.
    detection: { type: "check", pattern: "github:improvement-label" },
    check: checkProductImprovements,
  },
  AUDIT_FRESHNESS_CRITERION,
];
