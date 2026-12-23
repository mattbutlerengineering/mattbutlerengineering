#!/usr/bin/env node
/** Session token & turn spend analyzer (#13267). Zero external dependencies. */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DISCOVERY_TOOLS = new Set(["Read", "Grep", "Glob"]);
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const VALIDATION_CMD_RE =
  /\b(typecheck|tsc\b|vitest|jest|playwright|eslint|prettier|lint\b|precheck|repo-audit|check:|pnpm\s+test|pnpm\s+build|git\s+push)\b/i;
const DISCOVERY_BASH_RE =
  /(?:^|&&|\|\||;)\s*(?:cd\s+[^\s;&|]+\s*&&\s*)?(?:rg|grep|find|ls|cat|head|tail|sed\s+-n|wc|git\s+(?:log|show|status|diff|grep|ls-files))\b/;
const PRE_PUSH_RE = /pre-push-typecheck|git\s+push/;
const FAIL_TEXT_RE = /\bFAIL\b|error TS\d+|ELIFECYCLE|exit code [1-9]|TS\d{4}/i;

const pct = (part, total) => (total === 0 ? 0 : Math.round((part / total) * 1000) / 10);

export function classifyToolCall(toolUse) {
  const name = toolUse?.name ?? "";
  if (DISCOVERY_TOOLS.has(name)) return "discovery";
  if (EDIT_TOOLS.has(name)) return "edit";
  if (name === "Bash") {
    const cmd = String(toolUse?.input?.command ?? "");
    if (VALIDATION_CMD_RE.test(cmd)) return "validation";
    if (DISCOVERY_BASH_RE.test(cmd)) return "discovery";
  }
  return "other";
}

export function parseTranscriptLines(lines) {
  const msgs = new Map();
  const results = new Map();
  for (const raw of lines) {
    if (!raw?.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      continue;
    }
    if (obj.type === "assistant" && obj.message?.id) {
      const prev = msgs.get(obj.message.id) ?? { tools: [], usage: null };
      if (obj.message.usage) prev.usage = obj.message.usage;
      for (const c of obj.message.content ?? []) {
        if (c?.type === "tool_use" && !prev.tools.some((t) => t.id === c.id)) {
          prev.tools.push({ id: c.id, name: c.name, input: c.input ?? {} });
        }
      }
      msgs.set(obj.message.id, prev);
    } else if (obj.type === "user" && Array.isArray(obj.message?.content)) {
      for (const c of obj.message.content) {
        if (c?.type === "tool_result" && c.tool_use_id) {
          const text = typeof c.content === "string" ? c.content : JSON.stringify(c.content ?? "");
          results.set(c.tool_use_id, { isError: Boolean(c.is_error), text });
        }
      }
    }
  }
  const turns = { discovery: 0, editRetry: 0, other: 0 };
  const tokens = { discovery: 0, editRetry: 0, other: 0 };
  const toolCounts = {};
  let nonCacheTokens = 0,
    prePushRuns = 0,
    prePushFails = 0;
  let edited = false,
    lastValidationFailed = false;
  for (const m of msgs.values()) {
    const u = m.usage ?? {};
    const nc = (u.input_tokens ?? 0) + (u.output_tokens ?? 0);
    const tok = nc + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    if (m.tools.length === 0 && tok === 0) continue;
    nonCacheTokens += nc;
    let hasDisc = false,
      hasEdit = false,
      hasVal = false,
      valFailed = false;
    for (const t of m.tools) {
      toolCounts[t.name] = (toolCounts[t.name] ?? 0) + 1;
      const kind = classifyToolCall(t);
      if (kind === "discovery") hasDisc = true;
      else if (kind === "edit") hasEdit = true;
      else if (kind === "validation") {
        hasVal = true;
        const r = results.get(t.id);
        const failed = Boolean(r?.isError || FAIL_TEXT_RE.test(r?.text ?? ""));
        if (failed) valFailed = true;
        if (t.name === "Bash" && PRE_PUSH_RE.test(String(t.input?.command ?? ""))) {
          prePushRuns += 1;
          if (failed) prePushFails += 1;
        }
      }
    }
    const bucket =
      (edited && hasVal) || (lastValidationFailed && hasEdit)
        ? "editRetry"
        : hasDisc && !hasEdit && !hasVal
          ? "discovery"
          : "other";
    turns[bucket] += 1;
    tokens[bucket] += tok;
    if (hasEdit) edited = true;
    lastValidationFailed = hasVal ? valFailed : hasEdit ? false : lastValidationFailed;
  }
  return { turns, tokens, nonCacheTokens, prePushRuns, prePushFails, toolCounts };
}

export function aggregateSessions(sessions, opts = {}) {
  const discThr = opts.discoveryThresholdPct ?? 25;
  const pushThr = opts.prePushFailThresholdPct ?? 15;
  const turns = { discovery: 0, editRetry: 0, other: 0 };
  const tokens = { discovery: 0, editRetry: 0, other: 0 };
  const toolCounts = {};
  let nonCacheTokens = 0,
    prePushRuns = 0,
    prePushFails = 0;
  for (const s of sessions) {
    for (const k of ["discovery", "editRetry", "other"]) {
      turns[k] += s.turns[k] ?? 0;
      tokens[k] += s.tokens[k] ?? 0;
    }
    nonCacheTokens += s.nonCacheTokens ?? 0;
    prePushRuns += s.prePushRuns ?? 0;
    prePushFails += s.prePushFails ?? 0;
    for (const [name, count] of Object.entries(s.toolCounts ?? {}))
      toolCounts[name] = (toolCounts[name] ?? 0) + count;
  }
  const totalTurns = turns.discovery + turns.editRetry + turns.other;
  const totalTokens = tokens.discovery + tokens.editRetry + tokens.other;
  const discoveryTurnSharePct = pct(turns.discovery, totalTurns);
  const discoveryTokenSharePct = pct(tokens.discovery, totalTokens);
  const prePushFailRatePct = pct(prePushFails, prePushRuns);
  const proceed =
    discoveryTurnSharePct > discThr ||
    discoveryTokenSharePct > discThr ||
    prePushFailRatePct > pushThr;
  return {
    sessions: sessions.length,
    totalTurns,
    totalTokens,
    nonCacheTokens,
    turns,
    tokens,
    discoveryTurnSharePct,
    editRetryTurnSharePct: pct(turns.editRetry, totalTurns),
    otherTurnSharePct: pct(turns.other, totalTurns),
    discoveryTokenSharePct,
    editRetryTokenSharePct: pct(tokens.editRetry, totalTokens),
    otherTokenSharePct: pct(tokens.other, totalTokens),
    prePushRuns,
    prePushFails,
    prePushFailRatePct,
    topTools: Object.entries(toolCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10),
    recommendation: proceed ? "PROCEED_TS_LSP_TRIAL" : "CLOSE_TRIAL_ISSUES",
  };
}

export function formatMarkdownReport(s) {
  return [
    `# Session Token Audit (${s.sessions} sessions)`,
    "",
    "| Bucket | Turns | Turn Share | Tokens (incl. cache) | Token Share |",
    "| --- | ---: | ---: | ---: | ---: |",
    `| Code discovery | ${s.turns.discovery} | ${s.discoveryTurnSharePct}% | ${s.tokens.discovery} | ${s.discoveryTokenSharePct}% |`,
    `| Edit/validate retries | ${s.turns.editRetry} | ${s.editRetryTurnSharePct}% | ${s.tokens.editRetry} | ${s.editRetryTokenSharePct}% |`,
    `| Other | ${s.turns.other} | ${s.otherTurnSharePct}% | ${s.tokens.other} | ${s.otherTokenSharePct}% |`,
    `| **Total** | **${s.totalTurns}** | **100%** | **${s.totalTokens}** | **100%** |`,
    "",
    `- Non-cache tokens (input + output): ${s.nonCacheTokens}`,
    `- Pre-push checks: ${s.prePushFails}/${s.prePushRuns} failed (${s.prePushFailRatePct}%)`,
    `- Recommendation: **${s.recommendation}**`,
  ].join("\n");
}

export function collectSessionFiles({
  projectsDir = join(homedir(), ".claude", "projects"),
  filter = "mattbutlerengineering",
  limit = 30,
  minTurns = 5,
} = {}) {
  if (!existsSync(projectsDir)) return [];
  const main = [];
  for (const dir of readdirSync(projectsDir)) {
    if (filter && !dir.includes(filter)) continue;
    const fullDir = join(projectsDir, dir);
    if (!statSync(fullDir).isDirectory()) continue;
    for (const f of readdirSync(fullDir)) {
      if (!f.endsWith(".jsonl")) continue;
      const fp = join(fullDir, f);
      const st = statSync(fp);
      if (st.size >= 50_000)
        main.push({
          fp,
          subDir: join(fullDir, f.replace(/\.jsonl$/, ""), "subagents"),
          mtime: st.mtimeMs,
        });
    }
  }
  main.sort((a, b) => b.mtime - a.mtime);
  const selected = [];
  for (const item of main) {
    if (selected.length >= limit) break;
    const files = [item.fp];
    if (existsSync(item.subDir))
      files.push(
        ...readdirSync(item.subDir)
          .filter((f) => f.endsWith(".jsonl"))
          .map((f) => join(item.subDir, f))
      );
    const parsed = files.map((fp) => parseTranscriptLines(readFileSync(fp, "utf8").split("\n")));
    const merged = aggregateSessions(parsed);
    const toolCounts = {};
    for (const p of parsed)
      for (const [name, c] of Object.entries(p.toolCounts))
        toolCounts[name] = (toolCounts[name] ?? 0) + c;
    if (merged.totalTurns >= minTurns)
      selected.push({ ...merged, subagentFiles: files.length - 1, toolCounts });
  }
  return selected;
}

const isMain = () => {
  try {
    return (
      Boolean(process.argv[1]) &&
      realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
    );
  } catch {
    return false;
  }
};
if (isMain()) {
  const args = process.argv.slice(2);
  const flag = (name, def) => (args.includes(name) ? args[args.indexOf(name) + 1] : def);
  const sessions = collectSessionFiles({
    projectsDir: flag("--dir", join(homedir(), ".claude", "projects")),
    filter: flag("--filter", "mattbutlerengineering"),
    limit: Number(flag("--limit", 30)),
    minTurns: Number(flag("--min-turns", 5)),
  });
  const summary = aggregateSessions(sessions);
  process.stdout.write(
    args.includes("--json")
      ? `${JSON.stringify(summary, null, 2)}\n`
      : `${formatMarkdownReport(summary)}\n`
  );
}
