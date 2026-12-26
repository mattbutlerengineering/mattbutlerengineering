#!/usr/bin/env node
/**
 * Paired ablation harness: plain `rg` + `trace.py` vs `tobi/qmd` over `docs/` (#13282).
 *
 * Uses Node.js built-ins only. Never modifies the repository.
 *
 * Usage:
 *   node scripts/ablate-qmd.mjs --tasks-only
 *   node scripts/ablate-qmd.mjs --run \
 *     --qmd-bin <path> --rg-dir <dir> \
 *     --xdg-config <dir> --xdg-cache <dir> \
 *     --out <results.json> [--model sonnet] [--max-turns 12] [--timeout-ms 180000] [--filter <id>]
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const TASKS = [
  {
    id: "t01-availability-pipeline-phone",
    category: "Living spec",
    prompt:
      "In the Hospitality availability engine, what are the 8 pipeline gates in exact order, which three checks support soft overrides, and which two things does the phone channel skip? Cite the doc path.",
    expectedDocs: ["docs/spec/hospitality/availability.md"],
    checks: [
      {
        label: "8 pipeline gates in order",
        pattern:
          /venue_gate[\s\S]*booking_window[\s\S]*resolve_day[\s\S]*service_filter[\s\S]*seating_times[\s\S]*blocks[\s\S]*guest_access[\s\S]*capacity/i,
      },
      { label: "soft override party_size", pattern: /party_size/i },
      { label: "soft override after_last_seating", pattern: /after_last_seating/i },
      { label: "soft override pacing", pattern: /\bpacing\b/i },
      { label: "phone skips booking_window", pattern: /phone[\s\S]{0,80}booking_window/i },
      { label: "phone skips seating grid", pattern: /seating\s+grid/i },
      { label: "cites availability spec", pattern: /docs\/spec\/hospitality\/availability\.md/i },
    ],
  },
  {
    id: "t02-waitlist-eligibility-and-skip",
    category: "KB (conceptual)",
    prompt:
      "For our future-date refill mechanisms, which two availability-pipeline refusal codes make a request eligible for `TimeWaitlist`, what refusal code is reported instead if every suitable table is blocked, and which actor causes time upgrades (`onOpeningFreed`) to be skipped? Cite the doc path.",
    expectedDocs: ["docs/kb/dual-waitlist-slot-alert-cancellation.md"],
    checks: [
      { label: "refusal no_table", pattern: /no_table/i },
      { label: "refusal pacing", pattern: /\bpacing\b/i },
      { label: "all blocked reports blocked", pattern: /\bblocked\b/i },
      { label: "skip actor system:time-upgrade", pattern: /system:time-upgrade/i },
      {
        label: "cites dual-waitlist kb",
        pattern: /docs\/kb\/dual-waitlist-slot-alert-cancellation\.md/i,
      },
    ],
  },
  {
    id: "t03-stripe-cancel-and-webhook-errors",
    category: "KB (technical)",
    prompt:
      "For Stripe deposit webhooks, which five exact `payment_intent.canceled` reasons transition a deposit to `refunded` (instead of `uncollectable`), what HTTP status codes does `stripeWebhookRoutes` return when `STRIPE_WEBHOOK_SECRET` is unset vs when `rawBody` is missing, and what happens when `withDepositVenueContext` finds zero or multiple matching rows? Cite the doc path.",
    expectedDocs: ["docs/kb/stripe-deposit-webhook-quirks.md"],
    checks: [
      { label: "reason null", pattern: /\bnull\b/i },
      { label: "reason requested_by_customer", pattern: /requested_by_customer/i },
      { label: "reason duplicate", pattern: /\bduplicate\b/i },
      { label: "reason fraudulent", pattern: /\bfraudulent\b/i },
      { label: "reason abandoned", pattern: /\babandoned\b/i },
      { label: "503 when secret unset", pattern: /\b503\b/ },
      { label: "500 when rawBody missing", pattern: /\b500\b/ },
      { label: "no-op 200 and warn/null", pattern: /\b200\b/ },
      { label: "logs warn", pattern: /\bwarn\b/i },
      { label: "cites stripe kb", pattern: /docs\/kb\/stripe-deposit-webhook-quirks\.md/i },
    ],
  },
  {
    id: "t04-postgres-rls-escape-hatch",
    category: "KB (paraphrase)",
    prompt:
      "Why can't our cross-venue database read function be written in `LANGUAGE sql` or use `CREATE FUNCTION ... SET app.cross_venue = 'on'`, and what is the function's exact name? Cite the doc path.",
    expectedDocs: ["docs/kb/postgres-rls-owner-and-force.md"],
    checks: [
      { label: "function app_cross_venue_venues", pattern: /app_cross_venue_venues/i },
      { label: "sql can be inlined", pattern: /inlin/i },
      { label: "must be plpgsql", pattern: /\bplpgsql\b/i },
      {
        label: "permission denied to set parameter",
        pattern: /permission denied to set parameter/i,
      },
      { label: "cites postgres rls kb", pattern: /docs\/kb\/postgres-rls-owner-and-force\.md/i },
    ],
  },
  {
    id: "t05-migration-locking-hazards",
    category: "ADR",
    prompt:
      "Which five SQL locking hazards does our new-migration safety scanner flag in `repo-audit`, what inline comment marker suppresses an intentional hazard (and what finding name triggers if it has no reason), and why was `squawk` rejected? Cite the doc path.",
    expectedDocs: [
      "docs/adr/ADR-069-new-migrations-are-scanned-for-locking-hazards-in-repo-audit.md",
    ],
    checks: [
      { label: "hazard create-index", pattern: /create-index/i },
      { label: "hazard add-column-not-null", pattern: /add-column-not-null/i },
      { label: "hazard alter-column-type", pattern: /alter-column-type/i },
      { label: "hazard add-constraint", pattern: /add-constraint/i },
      { label: "hazard rename", pattern: /\brename\b/i },
      { label: "marker UNSAFE-OK:", pattern: /UNSAFE-OK:/ },
      { label: "finding unsafe-ok-without-reason", pattern: /unsafe-ok-without-reason/i },
      { label: "squawk rejected reason", pattern: /binary\s+dependenc/i },
      { label: "cites ADR-069", pattern: /ADR-069/i },
    ],
  },
  {
    id: "t06-dynamic-og-image-verdict",
    category: "Evaluation (paraphrase)",
    prompt:
      "Why did we decide NOT to generate dynamic social-preview card images on the Cloudflare Worker for guest invites—was it bundle size or CPU time—and what were the exact Workers Free CPU limit and measured warm render times? Cite the doc path.",
    expectedDocs: ["docs/evaluations/2026-11-11-dynamic-invite-og-image.md"],
    checks: [
      { label: "CPU time not bundle size", pattern: /CPU\s+time/i },
      { label: "10 ms limit", pattern: /\b10\s*ms\b/i },
      { label: "Satori warm 2-4 ms", pattern: /2\s*[-–]\s*4\s*ms/i },
      { label: "resvg warm 16 ms", pattern: /16\s*ms/i },
      {
        label: "cites og evaluation",
        pattern: /docs\/evaluations\/2026-11-11-dynamic-invite-og-image\.md/i,
      },
    ],
  },
  {
    id: "t07-edge-analytics-counts",
    category: "Runbook (paraphrase)",
    prompt:
      "How do we check how many visitor requests hit a public route at the Cloudflare edge without cookies, what SQL aggregation expression must be used instead of `COUNT()` (and why), and what are the allowed `--days` range and dataset name? Cite the doc path.",
    expectedDocs: ["docs/runbooks/edge-usage.md"],
    checks: [
      { label: "script edge-usage.mjs", pattern: /edge-usage\.mjs/i },
      { label: "SUM(_sample_interval)", pattern: /SUM\(_sample_interval\)/i },
      { label: "samples under load", pattern: /sampl/i },
      { label: "days range 1 to 90", pattern: /\b1\b[\s\S]{0,15}\b90\b/ },
      { label: "dataset edge_requests", pattern: /edge_requests/i },
      { label: "cites edge-usage runbook", pattern: /docs\/runbooks\/edge-usage\.md/i },
    ],
  },
  {
    id: "t08-time-upgrades-host-pause",
    category: "Runbook (ops)",
    prompt:
      "During the reservation time-upgrades pilot, under what exact condition can a `host` pause `time_upgrade_mode` to `DISABLED`, what HTTP status is returned otherwise, and what SQL lock prevents races with an in-flight `bookSlot` upgrade? Cite the doc path.",
    expectedDocs: ["docs/runbooks/reservation-time-upgrades-pilot.md"],
    checks: [
      {
        label: "host_emergency_close = true",
        pattern: /host_emergency_close\s*(?:=\s*true|is\s+true|\(true\)|true)/i,
      },
      { label: "HTTP 403", pattern: /\b403\b/ },
      { label: "FOR UPDATE lock", pattern: /FOR\s+UPDATE/i },
      { label: "FOR SHARE lock", pattern: /FOR\s+SHARE/i },
      {
        label: "cites pilot runbook",
        pattern: /docs\/runbooks\/reservation-time-upgrades-pilot\.md/i,
      },
    ],
  },
  {
    id: "t09-pr-tier-size-and-keywords",
    category: "Governance / reference",
    prompt:
      'How many added review-surface lines trigger a one-tier PR escalation, which markdown paths are excluded from that line count, and why does checking the PR template\'s "No hardcoded secrets or credentials" checkbox not escalate a PR? Cite the doc path.',
    expectedDocs: ["docs/change-tiers.md", "docs/claude-reference/labels-merge-gates.md"],
    checks: [
      { label: "1000 lines", pattern: /\b1,?000\b/ },
      { label: "excludes dependency-graph.md", pattern: /dependency-graph\.md/i },
      { label: "excludes docs/features", pattern: /docs\/features/i },
      { label: "excludes docs/fixes", pattern: /docs\/fixes/i },
      { label: "checklist lines stripped", pattern: /checklist|stripped/i },
      {
        label: "cites change-tiers or labels-merge-gates",
        pattern: /docs\/(?:change-tiers|claude-reference\/labels-merge-gates)\.md/i,
      },
    ],
  },
  {
    id: "t10-venue-availability-lifecycle",
    category: "Pipeline run / trace",
    prompt:
      "For the `feature:venue-availability` pipeline run, what dates are `prd.md` and `release.md` dated, what was the review verdict quoted in `release.md` (with its exact major vs critical finding counts), and what Prisma migration name is listed for Phase 1? Cite the doc path.",
    expectedDocs: [
      "docs/features/venue-availability/release.md",
      "docs/features/venue-availability/prd.md",
    ],
    checks: [
      { label: "prd date 2026-10-25", pattern: /2026-10-25/ },
      { label: "release date 2026-10-26", pattern: /2026-10-26/ },
      { label: "verdict not ready to ship as is", pattern: /not ready to ship as is/i },
      { label: "6 major findings", pattern: /\b(?:6|six)\s+major/i },
      { label: "0 critical findings", pattern: /\b(?:0|no|zero)\s+critical/i },
      { label: "migration name", pattern: /20261025000000_add_venue_availability/ },
      { label: "cites venue-availability docs", pattern: /docs\/features\/venue-availability\//i },
    ],
  },
];

const ARM_PROMPTS = {
  rg: [
    "You are answering a read-only documentation lookup question about `docs/` in this repository.",
    "Use ONLY `rg` (ripgrep), `CI=1 python3 tools/factory/trace.py --root . <key>`, and `Read` to inspect files under `docs/`.",
    "Do not modify any files and do not use `qmd`.",
    "Reply concisely with every requested fact and the exact `docs/...` file path(s).",
  ].join(" "),
  qmd: [
    "You are answering a read-only documentation lookup question about `docs/` in this repository using the pre-built `qmd` index (collection `docs`).",
    "Use ONLY `qmd` CLI commands (`qmd search`, `qmd vsearch`, `qmd query`, `qmd get`, `qmd multi-get`, `qmd ls`) and `Read` (only to open a file path returned by `qmd` if needed).",
    "Do not use `rg`, `grep`, `find`, `git`, or `trace.py`, and do not modify any files.",
    "Reply concisely with every requested fact and the exact `docs/...` file path(s).",
  ].join(" "),
};

const RG_FORBIDDEN_RE = /\bqmd\b/;
const QMD_FORBIDDEN_RE = /\b(rg|ripgrep|grep|egrep|fgrep|trace\.py)\b/;

export function gradeAnswer(task, answer) {
  const text = String(answer ?? "");
  const matched = [];
  const missed = [];
  for (const check of task.checks) {
    if (check.pattern.test(text)) {
      matched.push(check.label);
    } else {
      missed.push(check.label);
    }
  }
  return { passed: missed.length === 0, matched, missed };
}

export function extractMetrics(rawOutput) {
  const lines = String(rawOutput ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const toolsUsed = [];
  const commandsUsed = [];
  let resultEvent = null;

  for (const line of lines) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event?.type === "assistant" && Array.isArray(event.message?.content)) {
      for (const block of event.message.content) {
        if (block?.type === "tool_use") {
          toolsUsed.push(String(block.name ?? ""));
          if (block.name === "Bash" && typeof block.input?.command === "string") {
            commandsUsed.push(block.input.command);
          }
        }
      }
    } else if (event?.type === "result") {
      resultEvent = event;
    }
  }

  if (!resultEvent) {
    const fallback = JSON.parse(String(rawOutput ?? "{}"));
    resultEvent = fallback;
  }

  const usage = resultEvent.usage ?? {};
  const inputTokens = Number(usage.input_tokens ?? 0);
  const outputTokens = Number(usage.output_tokens ?? 0);
  const cacheCreationTokens = Number(usage.cache_creation_input_tokens ?? 0);
  const cacheReadTokens = Number(usage.cache_read_input_tokens ?? 0);

  return {
    turns: Number(resultEvent.num_turns ?? 0),
    inputTokens,
    outputTokens,
    cacheCreationTokens,
    cacheReadTokens,
    totalTokens: inputTokens + outputTokens + cacheCreationTokens + cacheReadTokens,
    nonCacheTokens: inputTokens + outputTokens,
    costUsd: Number(resultEvent.total_cost_usd ?? 0),
    durationMs: Number(resultEvent.duration_ms ?? 0),
    toolsUsed,
    commandsUsed,
    answer: String(resultEvent.result ?? ""),
    isError: Boolean(resultEvent.is_error),
  };
}

export function checkArmCompliance(arm, commandsUsed) {
  const re = arm === "rg" ? RG_FORBIDDEN_RE : QMD_FORBIDDEN_RE;
  const violations = [];
  for (const cmd of commandsUsed) {
    if (re.test(cmd)) violations.push(cmd);
  }
  return { compliant: violations.length === 0, violations };
}

export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeVerdict(pairs) {
  const count = pairs.length;
  const rgPassCount = pairs.filter((p) => p.rg.passed).length;
  const qmdPassCount = pairs.filter((p) => p.qmd.passed).length;
  const rgPassRate = count === 0 ? 0 : rgPassCount / count;
  const qmdPassRate = count === 0 ? 0 : qmdPassCount / count;
  const rgMedianTokens = median(pairs.map((p) => p.rg.totalTokens));
  const qmdMedianTokens = median(pairs.map((p) => p.qmd.totalTokens));
  const medianTokenReductionPct =
    rgMedianTokens === 0 ? 0 : ((rgMedianTokens - qmdMedianTokens) / rgMedianTokens) * 100;
  const rgMedianNonCacheTokens = median(pairs.map((p) => p.rg.nonCacheTokens));
  const qmdMedianNonCacheTokens = median(pairs.map((p) => p.qmd.nonCacheTokens));
  const rgMedianTurns = median(pairs.map((p) => p.rg.turns));
  const qmdMedianTurns = median(pairs.map((p) => p.qmd.turns));
  const rgTotalCostUsd = pairs.reduce((acc, p) => acc + p.rg.costUsd, 0);
  const qmdTotalCostUsd = pairs.reduce((acc, p) => acc + p.qmd.costUsd, 0);
  const verdict = qmdPassRate >= rgPassRate && medianTokenReductionPct >= 20 ? "ADOPT" : "SKIP";

  return {
    taskCount: count,
    rgPassCount,
    qmdPassCount,
    rgPassRate,
    qmdPassRate,
    rgMedianTokens,
    qmdMedianTokens,
    medianTokenReductionPct,
    rgMedianNonCacheTokens,
    qmdMedianNonCacheTokens,
    rgMedianTurns,
    qmdMedianTurns,
    rgTotalCostUsd,
    qmdTotalCostUsd,
    verdict,
  };
}

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);

export function aggregateReplicates(reports) {
  const byTask = new Map();
  const allPairs = [];

  for (const report of reports) {
    for (const pair of report.pairs ?? []) {
      allPairs.push(pair);
      if (!byTask.has(pair.id)) byTask.set(pair.id, []);
      byTask.get(pair.id).push(pair);
    }
  }

  const perTask = [];
  for (const [id, taskPairs] of byTask.entries()) {
    perTask.push({
      id,
      runs: taskPairs.length,
      rgPassCount: taskPairs.filter((p) => p.rg.passed).length,
      qmdPassCount: taskPairs.filter((p) => p.qmd.passed).length,
      rgMedianTokens: median(taskPairs.map((p) => p.rg.totalTokens)),
      qmdMedianTokens: median(taskPairs.map((p) => p.qmd.totalTokens)),
      rgMedianTurns: median(taskPairs.map((p) => p.rg.turns)),
      qmdMedianTurns: median(taskPairs.map((p) => p.qmd.turns)),
      rgMedianNonCacheTokens: median(taskPairs.map((p) => p.rg.nonCacheTokens)),
      qmdMedianNonCacheTokens: median(taskPairs.map((p) => p.qmd.nonCacheTokens)),
      rgMeanCostUsd: mean(taskPairs.map((p) => p.rg.costUsd)),
      qmdMeanCostUsd: mean(taskPairs.map((p) => p.qmd.costUsd)),
      rgMeanDurationMs: mean(taskPairs.map((p) => p.rg.durationMs)),
      qmdMeanDurationMs: mean(taskPairs.map((p) => p.qmd.durationMs)),
    });
  }

  const basePooled = computeVerdict(allPairs);
  const rgTaskMed = median(perTask.map((t) => t.rgMedianTokens));
  const qmdTaskMed = median(perTask.map((t) => t.qmdMedianTokens));
  const perTaskMedianTokenReductionPct =
    rgTaskMed === 0 ? 0 : ((rgTaskMed - qmdTaskMed) / rgTaskMed) * 100;
  const pairedDeltas = allPairs
    .filter((p) => p.rg.totalTokens > 0)
    .map((p) => ((p.rg.totalTokens - p.qmd.totalTokens) / p.rg.totalTokens) * 100);

  return {
    replicateCount: reports.length,
    perTask,
    pooled: {
      ...basePooled,
      perTaskMedianTokenReductionPct,
      medianPairedDeltaPct: median(pairedDeltas),
      rgSumTokens: allPairs.reduce((acc, p) => acc + p.rg.totalTokens, 0),
      qmdSumTokens: allPairs.reduce((acc, p) => acc + p.qmd.totalTokens, 0),
      rgSumNonCacheTokens: allPairs.reduce((acc, p) => acc + p.rg.nonCacheTokens, 0),
      qmdSumNonCacheTokens: allPairs.reduce((acc, p) => acc + p.qmd.nonCacheTokens, 0),
      rgTotalDurationMs: allPairs.reduce((acc, p) => acc + p.rg.durationMs, 0),
      qmdTotalDurationMs: allPairs.reduce((acc, p) => acc + p.qmd.durationMs, 0),
      qmdTokenWins: allPairs.filter((p) => p.qmd.totalTokens < p.rg.totalTokens).length,
      qmdCostWins: allPairs.filter((p) => p.qmd.costUsd < p.rg.costUsd).length,
      qmdLatencyWins: allPairs.filter((p) => p.qmd.durationMs < p.rg.durationMs).length,
    },
  };
}

const fmtInt = (n) => Math.round(n).toLocaleString("en-US");
const fmtPct = (n) => `${n >= 0 ? "-" : "+"}${Math.abs(n).toFixed(1)}%`;

export function formatAblationMarkdown({ pairs, summary, model, headCommit }) {
  const lines = [
    `# Paired Ablation: \`tobi/qmd\` vs \`rg\` + \`trace.py\` (\`${headCommit}\`, \`${model}\`)`,
    "",
    `Verdict: **${summary.verdict}**`,
    "",
    "| Task | Pass (rg → qmd) | Turns (rg → qmd) | Total Tokens incl. cache (rg → qmd, Δ) | Non-cache (rg → qmd) | Cost USD (rg → qmd) | Time s (rg → qmd) |",
    "| --- | :---: | :---: | :---: | :---: | :---: | :---: |",
  ];

  for (const p of pairs) {
    const deltaPct =
      p.rg.totalTokens === 0
        ? 0
        : ((p.rg.totalTokens - p.qmd.totalTokens) / p.rg.totalTokens) * 100;
    const rgMark = p.rg.passed ? "PASS" : "FAIL";
    const qmdMark = p.qmd.passed ? "PASS" : "FAIL";
    lines.push(
      `| \`${p.id}\` | ${rgMark} → ${qmdMark} | ${p.rg.turns} → ${p.qmd.turns} | ${fmtInt(p.rg.totalTokens)} → ${fmtInt(p.qmd.totalTokens)} (${fmtPct(deltaPct)}) | ${fmtInt(p.rg.nonCacheTokens)} → ${fmtInt(p.qmd.nonCacheTokens)} | $${p.rg.costUsd.toFixed(4)} → $${p.qmd.costUsd.toFixed(4)} | ${(p.rg.durationMs / 1000).toFixed(1)} → ${(p.qmd.durationMs / 1000).toFixed(1)} |`
    );
  }

  lines.push(
    "",
    "| Metric | `rg` + `trace.py` | `tobi/qmd` | Delta |",
    "| --- | ---: | ---: | ---: |",
    `| Pass rate | ${summary.rgPassCount}/${summary.taskCount} (${(summary.rgPassRate * 100).toFixed(0)}%) | ${summary.qmdPassCount}/${summary.taskCount} (${(summary.qmdPassRate * 100).toFixed(0)}%) | ${((summary.qmdPassRate - summary.rgPassRate) * 100).toFixed(0)} pp |`,
    `| Median turns | ${summary.rgMedianTurns} | ${summary.qmdMedianTurns} | ${(summary.qmdMedianTurns - summary.rgMedianTurns).toFixed(1)} |`,
    `| Median total tokens (incl. cache) | ${fmtInt(summary.rgMedianTokens)} | ${fmtInt(summary.qmdMedianTokens)} | ${fmtPct(summary.medianTokenReductionPct)} |`,
    `| Median non-cache tokens | ${fmtInt(summary.rgMedianNonCacheTokens)} | ${fmtInt(summary.qmdMedianNonCacheTokens)} | ${summary.rgMedianNonCacheTokens === 0 ? "0.0%" : fmtPct(((summary.rgMedianNonCacheTokens - summary.qmdMedianNonCacheTokens) / summary.rgMedianNonCacheTokens) * 100)} |`,
    `| Total cost (USD) | $${summary.rgTotalCostUsd.toFixed(4)} | $${summary.qmdTotalCostUsd.toFixed(4)} | $${(summary.qmdTotalCostUsd - summary.rgTotalCostUsd).toFixed(4)} |`
  );

  return lines.join("\n");
}

function runArm({ arm, task, model, maxTurns, timeoutMs, rgDir, qmdBin, xdgConfig, xdgCache }) {
  const pathPrefix = arm === "rg" ? rgDir : dirname(qmdBin);
  const env = {
    ...process.env,
    PATH: `${pathPrefix}:${process.env.PATH ?? ""}`,
    ...(arm === "qmd"
      ? {
          XDG_CONFIG_HOME: xdgConfig,
          XDG_CACHE_HOME: xdgCache,
        }
      : {}),
  };

  const args = [
    "-p",
    "--safe-mode",
    "--strict-mcp-config",
    "--model",
    model,
    "--output-format",
    "stream-json",
    "--verbose",
    "--max-turns",
    String(maxTurns),
    "--no-session-persistence",
    "--permission-mode",
    "bypassPermissions",
    "--tools",
    "Read,Bash",
    "--append-system-prompt",
    ARM_PROMPTS[arm],
    "--",
    task.prompt,
  ];

  const proc = spawnSync("claude", args, {
    cwd: DEFAULT_ROOT,
    env,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });

  if (proc.error) {
    throw new Error(`[${task.id}/${arm}] spawn error: ${proc.error.message}`);
  }
  if (proc.status !== 0 && !proc.stdout.trim()) {
    throw new Error(`[${task.id}/${arm}] claude exited ${proc.status}: ${proc.stderr}`);
  }

  const metrics = extractMetrics(proc.stdout);
  const grade = gradeAnswer(task, metrics.answer);
  const compliance = checkArmCompliance(arm, metrics.commandsUsed);

  return {
    ...metrics,
    ...grade,
    ...compliance,
    exitCode: proc.status,
  };
}

function isMainModule() {
  try {
    return (
      Boolean(process.argv[1]) &&
      realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
    );
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const idx = args.indexOf(name);
    return idx === -1 ? null : (args[idx + 1] ?? null);
  };

  if (args.includes("--tasks-only")) {
    process.stdout.write(
      `${JSON.stringify(
        TASKS.map(({ id, category, prompt, expectedDocs, checks }) => ({
          id,
          category,
          prompt,
          expectedDocs,
          checkLabels: checks.map((c) => c.label),
        })),
        null,
        2
      )}\n`
    );
    process.exit(0);
  }

  if (args[0] === "--aggregate") {
    const files = args.slice(1);
    if (!files.length) {
      console.error("Usage: node scripts/ablate-qmd.mjs --aggregate <file1.json> [file2.json ...]");
      process.exit(1);
    }
    const reports = files.map((file) => JSON.parse(readFileSync(resolve(file), "utf8")));
    process.stdout.write(`${JSON.stringify(aggregateReplicates(reports), null, 2)}\n`);
    process.exit(0);
  }

  if (!args.includes("--run")) {
    console.error(
      "Usage: node scripts/ablate-qmd.mjs --tasks-only | --aggregate <files...> | --run [options]"
    );
    process.exit(1);
  }

  const qmdBin = flag("--qmd-bin");
  const rgDir = flag("--rg-dir");
  const xdgConfig = flag("--xdg-config");
  const xdgCache = flag("--xdg-cache");
  const outPath = flag("--out");
  const model = flag("--model") ?? "sonnet";
  const maxTurns = Number(flag("--max-turns") ?? 12);
  const timeoutMs = Number(flag("--timeout-ms") ?? 180000);
  const filter = flag("--filter");

  if (!qmdBin || !rgDir || !xdgConfig || !xdgCache || !outPath) {
    console.error("Missing required flags: --qmd-bin --rg-dir --xdg-config --xdg-cache --out");
    process.exit(1);
  }

  const headCommit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: DEFAULT_ROOT,
    encoding: "utf8",
  }).trim();

  const selected = filter ? TASKS.filter((t) => t.id.includes(filter)) : TASKS;
  if (!selected.length) {
    console.error(`No tasks matched --filter ${filter}`);
    process.exit(1);
  }

  const pairs = [];
  for (const task of selected) {
    process.stderr.write(`→ ${task.id} [rg] ... `);
    const rg = runArm({
      arm: "rg",
      task,
      model,
      maxTurns,
      timeoutMs,
      rgDir,
      qmdBin,
      xdgConfig,
      xdgCache,
    });
    process.stderr.write(
      `${rg.passed ? "PASS" : "FAIL"} (${rg.turns}t, ${fmtInt(rg.totalTokens)} tok, ${(rg.durationMs / 1000).toFixed(1)}s${rg.compliant ? "" : " NON-COMPLIANT"})\n`
    );

    process.stderr.write(`→ ${task.id} [qmd] ... `);
    const qmd = runArm({
      arm: "qmd",
      task,
      model,
      maxTurns,
      timeoutMs,
      rgDir,
      qmdBin,
      xdgConfig,
      xdgCache,
    });
    process.stderr.write(
      `${qmd.passed ? "PASS" : "FAIL"} (${qmd.turns}t, ${fmtInt(qmd.totalTokens)} tok, ${(qmd.durationMs / 1000).toFixed(1)}s${qmd.compliant ? "" : " NON-COMPLIANT"})\n`
    );

    pairs.push({ id: task.id, category: task.category, rg, qmd });
  }

  const summary = computeVerdict(pairs);
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    headCommit,
    model,
    maxTurns,
    timeoutMs,
    summary,
    pairs,
  };

  mkdirSync(dirname(resolve(outPath)), { recursive: true });
  writeFileSync(resolve(outPath), JSON.stringify(report, null, 2));
  process.stdout.write(`${formatAblationMarkdown({ pairs, summary, model, headCommit })}\n`);
}
