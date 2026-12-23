#!/usr/bin/env node

/**
 * Repeatable session token spend audit (#13267).
 *
 * Parses local Claude Code JSONL session transcripts (both top-level and
 * subagent transcripts) to measure what share of tool calls, turns, and tokens
 * goes to:
 *   - exploration  (Read/Grep/Glob/LS/WebSearch/WebFetch + read-only Bash)
 *   - verification (tests, typecheck, lint, prettier, build, repo-audit, push)
 *   - edit         (Edit/MultiEdit/Write/NotebookEdit)
 *   - other        (Agent/Task/Skill, GitHub CLI, git mutations, MCP tools)
 *   - text_only    (assistant turns with no tool calls)
 *
 * Important schema detail: Claude Code emits multiple `type: "assistant"`
 * JSONL lines per streaming turn (e.g., `thinking`, `text`, `tool_use`) that
 * share the same `message.id` and repeat `message.usage`. We deduplicate by
 * `message.id` (falling back to `uuid`), merge content blocks, and keep the
 * max/final usage counts per turn so tokens are never double-counted.
 *
 * Usage:
 *   node scripts/analyze-session-tokens.mjs [options]
 *
 * Options:
 *   --dir <path>         Transcript directory (repeatable; default: current cwd project dir)
 *   --limit <n>          Max qualifying sessions to include (default: 30)
 *   --min-turns <n>      Skip sessions with fewer assistant turns (default: 3)
 *   --no-subagents       Exclude <session>/subagents/*.jsonl transcripts
 *   --json               Print structured JSON report
 *   --markdown           Print Markdown report
 */

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

export const CATEGORIES = ["exploration", "verification", "edit", "other", "text_only"];

export const DEFAULT_THRESHOLDS = {
  explorationThresholdPct: 25,
  typecheckFailureThresholdPct: 20,
};

const EXPLORATION_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "WebSearch", "WebFetch"]);
const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

const TYPECHECK_BASH_RE =
  /(^|[;&|()\s])(pnpm\s+(run\s+)?typecheck|turbo\s+run\s+typecheck|tsc\b|npx\s+tsc\b|git\s+(-C\s+\S+\s+)?push\b)/;

const VERIFICATION_BASH_RE =
  /(^|[;&|()\s])(pnpm\s+(run\s+|exec\s+)?(test|lint|build|typecheck|repo-audit|check:[a-z0-9:-]+|size(:check)?|prettier|eslint|vitest|playwright|stryker)\b|npx\s+(vitest|tsc|eslint|prettier|playwright|turbo|stryker)\b|turbo\s+run\s+(test|lint|build|typecheck)\b|node\s+scripts\/(precheck|run-repo-audit|check-[a-z0-9-]+)\.mjs\b|git\s+(-C\s+\S+\s+)?push\b)/;

const EXPLORATION_BASH_RE =
  /^\s*(git\s+(-C\s+\S+\s+)?(grep|log|diff|status|ls-files|show)\b|rg\b|grep\b|find\b|ls\b|cat\b|head\b|tail\b|wc\b|sed\s+-n\b)/;

const TYPECHECK_ERROR_RE = /error\s+TS\d{4}|pre-push-typecheck|typecheck.*failed/i;

/**
 * Encodes a filesystem path into Claude Code's `~/.claude/projects/<dir>` key.
 * @param {string} cwd
 * @returns {string}
 */
export function encodeClaudeProjectDir(cwd) {
  return cwd.replace(/[/.]/g, "-");
}

function toNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function extractResultText(content) {
  if (typeof content === "string") return content.slice(0, 4000);
  if (Array.isArray(content)) {
    return content
      .filter(
        (item) =>
          item && typeof item === "object" && item.type === "text" && typeof item.text === "string"
      )
      .map((item) => item.text)
      .join("\n")
      .slice(0, 4000);
  }
  return "";
}

/**
 * Parses a Claude Code JSONL transcript into deduplicated assistant turns and
 * a map of tool results keyed by `tool_use_id`.
 *
 * @param {string} text
 * @returns {{
 *   turns: Array<{
 *     messageId: string,
 *     timestamp: string | null,
 *     usage: { inputTokens: number, outputTokens: number, cacheCreationTokens: number, cacheReadTokens: number },
 *     toolCalls: Array<{ id: string | null, name: string, input: Record<string, unknown> }>,
 *   }>,
 *   toolResults: Map<string, { isError: boolean, text: string }>,
 *   malformedLines: number,
 * }}
 */
export function parseTranscriptJsonl(text) {
  const turnMap = new Map();
  const toolResults = new Map();
  let malformedLines = 0;

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      malformedLines += 1;
      continue;
    }

    if (!entry || typeof entry !== "object") continue;

    if (entry.type === "user" && Array.isArray(entry.message?.content)) {
      for (const block of entry.message.content) {
        if (!block || typeof block !== "object" || block.type !== "tool_result") continue;
        if (typeof block.tool_use_id !== "string" || !block.tool_use_id) continue;
        toolResults.set(block.tool_use_id, {
          isError: Boolean(block.is_error),
          text: extractResultText(block.content),
        });
      }
      continue;
    }

    if (entry.type !== "assistant") continue;
    const message = entry.message;
    if (!message || typeof message !== "object") continue;
    if (message.model === "<synthetic>") continue;

    const messageId =
      typeof message.id === "string" && message.id
        ? message.id
        : typeof entry.uuid === "string" && entry.uuid
          ? entry.uuid
          : null;
    if (!messageId) continue;

    let turn = turnMap.get(messageId);
    if (!turn) {
      turn = {
        messageId,
        timestamp: typeof entry.timestamp === "string" ? entry.timestamp : null,
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheCreationTokens: 0,
          cacheReadTokens: 0,
        },
        toolCalls: [],
        seenToolIds: new Set(),
      };
      turnMap.set(messageId, turn);
    }

    if (message.usage && typeof message.usage === "object") {
      turn.usage.inputTokens = Math.max(
        turn.usage.inputTokens,
        toNumber(message.usage.input_tokens)
      );
      turn.usage.outputTokens = Math.max(
        turn.usage.outputTokens,
        toNumber(message.usage.output_tokens)
      );
      turn.usage.cacheCreationTokens = Math.max(
        turn.usage.cacheCreationTokens,
        toNumber(message.usage.cache_creation_input_tokens)
      );
      turn.usage.cacheReadTokens = Math.max(
        turn.usage.cacheReadTokens,
        toNumber(message.usage.cache_read_input_tokens)
      );
    }

    if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (!block || typeof block !== "object" || block.type !== "tool_use") continue;
        const callId = typeof block.id === "string" && block.id ? block.id : null;
        if (callId && turn.seenToolIds.has(callId)) continue;
        if (callId) turn.seenToolIds.add(callId);
        turn.toolCalls.push({
          id: callId,
          name: typeof block.name === "string" ? block.name : "unknown",
          input: block.input && typeof block.input === "object" ? block.input : {},
        });
      }
    }
  }

  const turns = [...turnMap.values()].map(({ seenToolIds: _seen, ...rest }) => rest);
  return { turns, toolResults, malformedLines };
}

/**
 * Classifies one tool call into a spend category.
 * @param {string} toolName
 * @param {Record<string, unknown>} [input]
 * @returns {{ category: "exploration" | "verification" | "edit" | "other", isTypecheck: boolean }}
 */
export function classifyToolCall(toolName, input = {}) {
  if (EXPLORATION_TOOLS.has(toolName)) {
    return { category: "exploration", isTypecheck: false };
  }
  if (EDIT_TOOLS.has(toolName)) {
    return { category: "edit", isTypecheck: false };
  }
  if (toolName === "Bash" || toolName === "bash") {
    const command = typeof input.command === "string" ? input.command : "";
    if (VERIFICATION_BASH_RE.test(command)) {
      return { category: "verification", isTypecheck: TYPECHECK_BASH_RE.test(command) };
    }
    if (EXPLORATION_BASH_RE.test(command)) {
      return { category: "exploration", isTypecheck: false };
    }
  }
  return { category: "other", isTypecheck: false };
}

function emptyBucket() {
  return { toolCalls: 0, turns: 0, allTokens: 0, nonCachedTokens: 0, outputTokens: 0 };
}

/**
 * Computes per-category token/turn attribution and retry metrics for one session.
 * @param {ReturnType<typeof parseTranscriptJsonl>} parsed
 * @param {{ file: string, source: "main" | "subagent" }} meta
 */
export function analyzeSession(parsed, { file, source }) {
  const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c, emptyBucket()]));
  const totals = {
    inputTokens: 0,
    outputTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    nonCachedTokens: 0,
    allTokens: 0,
    toolCalls: 0,
  };

  let typecheckCalls = 0;
  let typecheckFailureCount = 0;
  let verifyRetryLoops = 0;
  let lastVerifyFailed = false;
  let sawVerify = false;
  let sawEditAfterVerify = false;

  for (const turn of parsed.turns) {
    const nonCached =
      turn.usage.inputTokens + turn.usage.outputTokens + turn.usage.cacheCreationTokens;
    const all = nonCached + turn.usage.cacheReadTokens;

    totals.inputTokens += turn.usage.inputTokens;
    totals.outputTokens += turn.usage.outputTokens;
    totals.cacheCreationTokens += turn.usage.cacheCreationTokens;
    totals.cacheReadTokens += turn.usage.cacheReadTokens;
    totals.nonCachedTokens += nonCached;
    totals.allTokens += all;
    totals.toolCalls += turn.toolCalls.length;

    if (turn.toolCalls.length === 0) {
      byCategory.text_only.turns += 1;
      byCategory.text_only.allTokens += all;
      byCategory.text_only.nonCachedTokens += nonCached;
      byCategory.text_only.outputTokens += turn.usage.outputTokens;
      continue;
    }

    const weight = 1 / turn.toolCalls.length;
    let turnHadVerify = false;
    let turnHadEdit = false;
    let turnHadVerifyFailure = false;

    for (const call of turn.toolCalls) {
      const { category, isTypecheck } = classifyToolCall(call.name, call.input);
      const bucket = byCategory[category];
      bucket.toolCalls += 1;
      bucket.turns += weight;
      bucket.allTokens += all * weight;
      bucket.nonCachedTokens += nonCached * weight;
      bucket.outputTokens += turn.usage.outputTokens * weight;

      const result = call.id ? parsed.toolResults.get(call.id) : undefined;

      if (category === "edit") {
        turnHadEdit = true;
      }

      if (category === "verification") {
        turnHadVerify = true;
        const resultIsTypecheckError = Boolean(
          result?.text && TYPECHECK_ERROR_RE.test(result.text)
        );
        if (result?.isError || resultIsTypecheckError) {
          turnHadVerifyFailure = true;
        }
        if (isTypecheck) {
          typecheckCalls += 1;
          if (result?.isError || resultIsTypecheckError) {
            typecheckFailureCount += 1;
          }
        }
      }
    }

    if (turnHadVerifyFailure) {
      verifyRetryLoops += 1;
      lastVerifyFailed = true;
    } else if (turnHadVerify && sawVerify && sawEditAfterVerify && !lastVerifyFailed) {
      verifyRetryLoops += 1;
    } else if (turnHadVerify) {
      lastVerifyFailed = false;
    }

    if (turnHadVerify) {
      sawVerify = true;
      sawEditAfterVerify = false;
    } else if (turnHadEdit && sawVerify) {
      sawEditAfterVerify = true;
    }
  }

  return {
    file,
    source,
    turns: parsed.turns.length,
    totals,
    byCategory,
    typecheckCalls,
    typecheckFailureCount,
    verifyRetryLoops,
    malformedLines: parsed.malformedLines,
  };
}

function pct(part, whole) {
  if (!whole || !Number.isFinite(whole)) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

function summarizeGroup(sessions) {
  const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c, emptyBucket()]));
  const totals = {
    inputTokens: 0,
    outputTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    nonCachedTokens: 0,
    allTokens: 0,
    toolCalls: 0,
    turns: 0,
    typecheckCalls: 0,
    typecheckFailureCount: 0,
    typecheckFailureSessions: 0,
    verifyRetryLoops: 0,
  };

  for (const session of sessions) {
    totals.inputTokens += session.totals.inputTokens;
    totals.outputTokens += session.totals.outputTokens;
    totals.cacheCreationTokens += session.totals.cacheCreationTokens;
    totals.cacheReadTokens += session.totals.cacheReadTokens;
    totals.nonCachedTokens += session.totals.nonCachedTokens;
    totals.allTokens += session.totals.allTokens;
    totals.toolCalls += session.totals.toolCalls;
    totals.turns += session.turns;
    totals.typecheckCalls += session.typecheckCalls;
    totals.typecheckFailureCount += session.typecheckFailureCount;
    if (session.typecheckFailureCount > 0) totals.typecheckFailureSessions += 1;
    totals.verifyRetryLoops += session.verifyRetryLoops;

    for (const cat of CATEGORIES) {
      const dst = byCategory[cat];
      const src = session.byCategory[cat];
      dst.toolCalls += src.toolCalls;
      dst.turns += src.turns;
      dst.allTokens += src.allTokens;
      dst.nonCachedTokens += src.nonCachedTokens;
      dst.outputTokens += src.outputTokens;
    }
  }

  const byCategoryPct = Object.fromEntries(
    CATEGORIES.map((cat) => [
      cat,
      {
        toolCalls: pct(byCategory[cat].toolCalls, totals.toolCalls),
        turns: pct(byCategory[cat].turns, totals.turns),
        allTokens: pct(byCategory[cat].allTokens, totals.allTokens),
        nonCachedTokens: pct(byCategory[cat].nonCachedTokens, totals.nonCachedTokens),
        outputTokens: pct(byCategory[cat].outputTokens, totals.outputTokens),
      },
    ])
  );

  return {
    sessionCount: sessions.length,
    totals,
    byCategory,
    byCategoryPct,
    typecheckFailureSessionPct: pct(totals.typecheckFailureSessions, sessions.length),
  };
}

/**
 * Aggregates analyzed sessions and applies decision thresholds for `#13269`.
 *
 * @param {Array<ReturnType<typeof analyzeSession>>} sessions
 * @param {{ explorationThresholdPct?: number, typecheckFailureThresholdPct?: number }} [thresholds]
 */
export function aggregateSessions(sessions, thresholds = {}) {
  const explorationThresholdPct =
    thresholds.explorationThresholdPct ?? DEFAULT_THRESHOLDS.explorationThresholdPct;
  const typecheckFailureThresholdPct =
    thresholds.typecheckFailureThresholdPct ?? DEFAULT_THRESHOLDS.typecheckFailureThresholdPct;

  if (!Array.isArray(sessions) || sessions.length === 0) {
    return {
      available: false,
      sessionCount: 0,
      thresholds: { explorationThresholdPct, typecheckFailureThresholdPct },
      recommendation: "insufficient_data",
      reasons: ["no qualifying sessions met the minimum turn threshold"],
      totals: summarizeGroup([]).totals,
      byCategory: summarizeGroup([]).byCategory,
      byCategoryPct: summarizeGroup([]).byCategoryPct,
      typecheckFailureSessionPct: 0,
      bySource: {
        main: summarizeGroup([]),
        subagent: summarizeGroup([]),
      },
    };
  }

  const combined = summarizeGroup(sessions);
  const main = summarizeGroup(sessions.filter((s) => s.source === "main"));
  const subagent = summarizeGroup(sessions.filter((s) => s.source === "subagent"));

  const reasons = [];
  const explorationAllPct = combined.byCategoryPct.exploration.allTokens;
  const explorationNonCachedPct = combined.byCategoryPct.exploration.nonCachedTokens;
  if (explorationAllPct > explorationThresholdPct) {
    reasons.push(
      `exploration consumes ${explorationAllPct}% of all tokens (threshold >${explorationThresholdPct}%)`
    );
  } else if (explorationNonCachedPct > explorationThresholdPct) {
    reasons.push(
      `exploration consumes ${explorationNonCachedPct}% of non-cached tokens (threshold >${explorationThresholdPct}%)`
    );
  }
  if (combined.typecheckFailureSessionPct >= typecheckFailureThresholdPct) {
    reasons.push(
      `${combined.typecheckFailureSessionPct}% of sessions hit a typecheck failure (threshold >=${typecheckFailureThresholdPct}%)`
    );
  }

  return {
    available: true,
    ...combined,
    thresholds: { explorationThresholdPct, typecheckFailureThresholdPct },
    recommendation: reasons.length > 0 ? "proceed_to_lsp_trial" : "skip_lsp_trial",
    reasons:
      reasons.length > 0
        ? reasons
        : [
            `exploration is ${explorationAllPct}% of all tokens (${explorationNonCachedPct}% non-cached), below >${explorationThresholdPct}%`,
            `typecheck failures occurred in ${combined.typecheckFailureSessionPct}% of sessions, below >=${typecheckFailureThresholdPct}%`,
          ],
    bySource: { main, subagent },
  };
}

/**
 * Discovers top-level and optional subagent Claude Code JSONL transcripts,
 * sorted newest-first by mtime. Missing directories are skipped.
 *
 * @param {string[]} dirs
 * @param {{ includeSubagents?: boolean }} [opts]
 * @returns {Array<{ path: string, source: "main" | "subagent", mtimeMs: number }>}
 */
function tryReadMtimeMs(filePath) {
  try {
    return statSync(filePath, { throwIfNoEntry: false })?.mtimeMs ?? null;
  } catch (err) {
    if (err && typeof err === "object" && err.code === "EACCES") return null;
    throw err;
  }
}

export function discoverTranscriptFiles(dirs, { includeSubagents = true } = {}) {
  const found = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        const mtimeMs = tryReadMtimeMs(fullPath);
        if (mtimeMs !== null) found.push({ path: fullPath, source: "main", mtimeMs });
      } else if (includeSubagents && entry.isDirectory()) {
        const subDir = join(fullPath, "subagents");
        if (!existsSync(subDir)) continue;
        let subEntries;
        try {
          subEntries = readdirSync(subDir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const sub of subEntries) {
          if (!sub.isFile() || !sub.name.endsWith(".jsonl")) continue;
          const subPath = join(subDir, sub.name);
          const mtimeMs = tryReadMtimeMs(subPath);
          if (mtimeMs !== null) found.push({ path: subPath, source: "subagent", mtimeMs });
        }
      }
    }
  }

  return found.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Runs the session audit over transcript directories and returns the aggregate report.
 *
 * @param {{
 *   dirs: string[],
 *   limit?: number,
 *   minTurns?: number,
 *   includeSubagents?: boolean,
 *   thresholds?: { explorationThresholdPct?: number, typecheckFailureThresholdPct?: number },
 * }} opts
 */
export function runAnalysis({
  dirs,
  limit = 30,
  minTurns = 3,
  includeSubagents = true,
  thresholds,
}) {
  const candidates = discoverTranscriptFiles(dirs, { includeSubagents });
  const maxScan = Math.max(limit * 10, limit);
  const sessions = [];
  let scanned = 0;
  let skippedShort = 0;
  let skippedUnreadable = 0;

  for (const candidate of candidates) {
    if (sessions.length >= limit || scanned >= maxScan) break;
    scanned += 1;
    let text;
    try {
      text = readFileSync(candidate.path, "utf-8");
    } catch {
      skippedUnreadable += 1;
      continue;
    }
    const parsed = parseTranscriptJsonl(text);
    if (parsed.turns.length < minTurns) {
      skippedShort += 1;
      continue;
    }
    sessions.push(analyzeSession(parsed, { file: candidate.path, source: candidate.source }));
  }

  return {
    dirs,
    discoveredFiles: candidates.length,
    scannedFiles: scanned,
    skippedShort,
    skippedUnreadable,
    minTurns,
    includeSubagents,
    ...aggregateSessions(sessions, thresholds),
  };
}

function fmtInt(n) {
  return Math.round(n).toLocaleString("en-US");
}

function formatCategoryTable(group) {
  const lines = [
    "| Category | Tool calls | Turns | All tokens | Non-cached tokens | Output tokens |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const cat of CATEGORIES) {
    const b = group.byCategory[cat];
    const p = group.byCategoryPct[cat];
    lines.push(
      `| \`${cat}\` | ${fmtInt(b.toolCalls)} (${p.toolCalls}%) | ${b.turns.toFixed(1)} (${p.turns}%) | ${fmtInt(b.allTokens)} (${p.allTokens}%) | ${fmtInt(b.nonCachedTokens)} (${p.nonCachedTokens}%) | ${fmtInt(b.outputTokens)} (${p.outputTokens}%) |`
    );
  }
  return lines.join("\n");
}

/**
 * Formats an analysis report as Markdown.
 * @param {ReturnType<typeof runAnalysis>} report
 * @returns {string}
 */
export function formatMarkdownReport(report) {
  const lines = [
    "## Session Token Spend Summary",
    "",
    `- **Qualifying sessions:** ${report.sessionCount} (scanned ${report.scannedFiles ?? report.sessionCount}, skipped short: ${report.skippedShort ?? 0})`,
    `- **Split:** ${report.bySource.main.sessionCount} main / ${report.bySource.subagent.sessionCount} subagent`,
    `- **Total turns:** ${fmtInt(report.totals.turns)} | **Tool calls:** ${fmtInt(report.totals.toolCalls)}`,
    `- **All tokens:** ${fmtInt(report.totals.allTokens)} (non-cached: ${fmtInt(report.totals.nonCachedTokens)}, output: ${fmtInt(report.totals.outputTokens)})`,
    `- **Typecheck calls:** ${report.totals.typecheckCalls} | **Typecheck failures:** ${report.totals.typecheckFailureCount} across ${report.totals.typecheckFailureSessions} session(s) (${report.typecheckFailureSessionPct}%)`,
    `- **Verify/retry loops:** ${report.totals.verifyRetryLoops}`,
    "",
    "### Combined breakdown",
    "",
    formatCategoryTable(report),
    "",
    `### Main sessions (${report.bySource.main.sessionCount})`,
    "",
    formatCategoryTable(report.bySource.main),
    "",
    `### Subagent sessions (${report.bySource.subagent.sessionCount})`,
    "",
    formatCategoryTable(report.bySource.subagent),
    "",
    `### Recommendation: \`${report.recommendation}\``,
    "",
    ...report.reasons.map((r) => `- ${r}`),
  ];
  return lines.join("\n");
}

/* c8 ignore start -- CLI entrypoint, exercised manually rather than unit tests */
function parseArgs(argv) {
  const args = {
    dirs: [],
    limit: 30,
    minTurns: 3,
    includeSubagents: true,
    json: false,
    markdown: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dir" && argv[i + 1]) {
      args.dirs.push(resolve(argv[++i]));
    } else if (arg === "--limit" && argv[i + 1]) {
      args.limit = Number.parseInt(argv[++i], 10);
    } else if (arg === "--min-turns" && argv[i + 1]) {
      args.minTurns = Number.parseInt(argv[++i], 10);
    } else if (arg === "--no-subagents") {
      args.includeSubagents = false;
    } else if (arg === "--json") {
      args.json = true;
    } else if (arg === "--markdown") {
      args.markdown = true;
    }
  }
  if (args.dirs.length === 0) {
    args.dirs.push(join(homedir(), ".claude", "projects", encodeClaudeProjectDir(process.cwd())));
  }
  return args;
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = parseArgs(process.argv);
  const report = runAnalysis(args);
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (args.markdown) {
    process.stdout.write(`${formatMarkdownReport(report)}\n`);
  } else {
    process.stdout.write(`${formatMarkdownReport(report)}\n`);
  }
}
/* c8 ignore stop */
