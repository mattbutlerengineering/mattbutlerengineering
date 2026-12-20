/**
 * Render the canonical ACMM scorecard as a markdown report at
 * `.claude/acmm/report.md`.
 *
 * Layout:
 *   1. Score header (level, role, anti-pattern)
 *   2. Per-level threshold table
 *   3. Per-source summary (citations to ACMM / Fullsend / AEF / Reflect)
 *   4. Detected/missing breakdown grouped by level
 *   5. Cross-cutting overlay (learning, traceability)
 *   6. Trend table
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { loadLatestColdStart, scoreColdStart } from "../cold-start.js";
import { loadReasonBreakdown } from "../human-touch-reasons.js";
import { classifyEvalsReading } from "../evals-freshness.js";
import { describeBehavioralAge } from "../behavioral-freshness.js";
import { checkDetectionLabel, isCheckCriterion } from "./detection-label.js";
import { partitionMissingForNext, formatSinceLastRunCount } from "../next-level.js";

/**
 * @param {string} cwd
 * @param {Object} args
 * @param {import("../state.js").State} args.state
 * @param {Array<import("../sources/types.js").Criterion>} args.criteria
 * @param {Array<import("../sources/types.js").Source>} args.sources
 * @param {import("../computeLevel.js").LevelComputation} args.computation
 * @param {{added: string[], removed: string[], levelDelta: number, countDelta: number, priorLevel: number, priorCount: number} | null} [args.diff]
 * @param {Array<{id: string, substanceEvidence: string}>} [args.hollowCriteria]
 * @param {Array<{id: string, reason: string}>} [args.unverifiableCriteria]
 */
export function writeReport(
  cwd,
  { state, criteria, sources, computation, diff, hollowCriteria = [], unverifiableCriteria = [] }
) {
  const detectedSet = new Set(state.detectedIds ?? []);
  const date = new Date().toISOString().slice(0, 10);
  const coldStart = loadLatestColdStart(cwd);

  // Unverifiable criteria stay IN the denominator, counted as not-passed —
  // matching the level walk (`requiredByLevel` never subtracts them either).
  // Excluding them here made the headline read as almost-everything-passing
  // while the level math counted every one of them as a failure the whole
  // time (#5852 AC10). The count is still shown separately, below.
  const totalCriteriaCount = criteria.length;

  const lines = [];

  // ── Header ────────────────────────────────────────────────
  lines.push(`# ACMM Scorecard — Level ${computation.level} · ${computation.levelName}`);
  lines.push("");
  lines.push(
    `_Generated ${date} · ${detectedSet.size}/${totalCriteriaCount} criteria detected (${unverifiableCriteria.length} unverifiable) · role: **${computation.role}**_`
  );
  lines.push("");
  lines.push(
    `Canonical 6-level model ported from [kubestellar/console](https://github.com/kubestellar/console/tree/main/web/src/lib/acmm/sources). Cited from four source frameworks: ACMM, Fullsend, Agentic Engineering Framework, Claude Reflect. See [arXiv:2604.09388](https://arxiv.org/abs/2604.09388).`
  );
  lines.push("");

  if (computation.antiPattern) {
    lines.push(`> **Anti-pattern at this level:** ${computation.antiPattern}`);
    lines.push("");
  }
  if (computation.nextTransitionTrigger) {
    lines.push(`> **Next transition trigger:** ${computation.nextTransitionTrigger}`);
    lines.push("");
  }

  // ── Since-last-run diff (loop signal) ─────────────────────
  if (diff) {
    const arrow = diff.levelDelta > 0 ? "↑" : diff.levelDelta < 0 ? "↓" : null;
    const countSign = formatSinceLastRunCount(diff.countDelta, unverifiableCriteria.length);
    const detected = state.detectedIds?.length ?? 0;
    const levelStr = arrow
      ? `L${diff.priorLevel} ${arrow} L${computation.level}`
      : `L${computation.level} (unchanged)`;
    const headline =
      diff.levelDelta === 0 && diff.added.length === 0 && diff.removed.length === 0
        ? `**Since last run:** no change (still L${computation.level}, ${detected} detected).`
        : `**Since last run:** ${levelStr} · ${diff.priorCount} → ${detected} detected (${countSign}).`;
    lines.push(`## Since last run`);
    lines.push("");
    lines.push(headline);
    lines.push("");
    if (diff.removed.length > 0) {
      lines.push(
        `**Regressed (-${diff.removed.length}):** ${diff.removed.map((id) => `\`${id}\``).join(", ")}`
      );
      lines.push("");
    }
    if (diff.added.length > 0) {
      lines.push(
        `**Newly detected (+${diff.added.length}):** ${diff.added.map((id) => `\`${id}\``).join(", ")}`
      );
      lines.push("");
    }
  }

  // ── Hollow criteria (detected but substance failed) ───────
  if (hollowCriteria.length > 0) {
    lines.push(`## Hollow criteria (${hollowCriteria.length})`);
    lines.push("");
    lines.push(
      "These criteria were **detected** (file or pattern present) but their substance check failed. " +
        "Hollow criteria do **not** count toward level thresholds."
    );
    lines.push("");
    for (const h of hollowCriteria) {
      lines.push(`- **\`${h.id}\`** — ${h.substanceEvidence}`);
    }
    lines.push("");
  }

  // ── Unverifiable criteria (per-criterion reason) ────────────
  if (unverifiableCriteria.length > 0) {
    lines.push(`## Unverifiable criteria (${unverifiableCriteria.length})`);
    lines.push("");
    lines.push(
      "These criteria could **not** be verified; the reason for each is listed below. " +
        "Unverifiable criteria are **excluded** from level math and from the total count."
    );
    lines.push("");
    for (const u of unverifiableCriteria) {
      lines.push(`- **\`${u.id}\`** — ${u.reason}`);
    }
    lines.push("");
  }

  // Same partition --apply and the console use (#8847, #8849).
  const { confirmed: confirmedGaps, unverifiable: unknownGaps } = partitionMissingForNext(
    computation.missingForNextLevel,
    new Set(unverifiableCriteria.map((u) => u.id))
  );
  /** @param {string} heading */
  const pushStatusUnknown = (heading) => {
    if (unknownGaps.length === 0) return;
    lines.push(
      `${heading} Status unknown for next level (${unknownGaps.length}) \u2014 not filed by --apply`
    );
    lines.push("");
    for (const c of unknownGaps) lines.push(`- **\`${c.id}\`** \u2014 ${c.name}`);
    lines.push("");
  };

  // ── Next steps (top of report — most actionable first) ────
  if (confirmedGaps.length > 0) {
    const nextLevel = computation.level + 1;
    const det = computation.detectedByLevel[nextLevel] ?? 0;
    const req = computation.requiredByLevel[nextLevel] ?? 0;
    const needToClose = Math.max(0, Math.ceil(req * 0.7) - det);
    lines.push(
      `## Next steps — close ${needToClose} of ${confirmedGaps.length} L${nextLevel} gap${confirmedGaps.length === 1 ? "" : "s"}`
    );
    lines.push("");
    lines.push(
      `Each line below is a concrete remediation hint derived from the criterion's detection paths. The cheapest path to L${nextLevel} is to satisfy the ${needToClose} cheapest items.`
    );
    lines.push("");
    for (const c of confirmedGaps) {
      const patterns = Array.isArray(c.detection.pattern)
        ? c.detection.pattern
        : [c.detection.pattern];
      const fixHint = isCheckCriterion(c)
        ? `satisfy ${checkDetectionLabel(c)}`
        : remediationHint(patterns);
      lines.push(`- **\`${c.id}\`** — ${c.name}`);
      lines.push(`  → ${fixHint}`);
    }
    lines.push("");
  }

  // ── Per-level threshold table ─────────────────────────────
  lines.push("## Per-level threshold");
  lines.push("");
  lines.push(
    "Each level needs ≥70% of its scannable criteria detected (L2 needs only 1). " +
      "Margin = detected − ceil(0.7 × required): how many currently-detected criteria " +
      "could be lost before this level drops. Margin ≤ 1 is flagged — it's one " +
      "regression away."
  );
  lines.push("");
  lines.push("| Level | Detected | Required | % | Margin | Passed |");
  lines.push("|---|---|---|---|---|---|");
  for (const n of [2, 3, 4, 5, 6]) {
    const det = computation.detectedByLevel[n] ?? 0;
    const req = computation.requiredByLevel[n] ?? 0;
    const pct = req > 0 ? Math.round((det / req) * 100) : 0;
    const passed = computation.level >= n ? "✅" : "❌";
    const margin = computation.marginByLevel?.[n];
    const marginCell = margin === undefined ? "—" : margin <= 1 ? `⚠️ ${margin}` : `${margin}`;
    lines.push(`| L${n} | ${det} | ${req} | ${pct}% | ${marginCell} | ${passed} |`);
  }
  lines.push("");
  lines.push(
    `Prerequisites (L0, soft indicator): **${computation.prerequisites.met}/${computation.prerequisites.total}**`
  );
  lines.push("");

  // ── Per-source summary ────────────────────────────────────
  lines.push("## By source framework");
  lines.push("");
  lines.push("| Source | Detected | Total | Citation |");
  lines.push("|---|---|---|---|");
  for (const src of sources) {
    const total = src.criteria.length;
    const det = src.criteria.filter((c) => detectedSet.has(c.id)).length;
    const sourceCell = src.url ? `[${src.name}](${src.url})` : src.name;
    const citationCell = src.citation ?? "—";
    lines.push(`| ${sourceCell} | ${det} | ${total} | ${citationCell} |`);
  }
  lines.push("");

  // ── Signal quality (behavioral, beyond path-existence) ───
  const flake = state.behavioral?.flake;
  if (flake) {
    const pct = (flake.rate_30d * 100).toFixed(1);
    const n = flake.sample_size;
    const icon = n < 5 ? "·" : flake.rate_30d < 0.01 ? "✅" : flake.rate_30d <= 0.05 ? "⚠️" : "❌";
    const note = n < 5 ? " (insufficient data)" : "";
    lines.push("## Signal quality");
    lines.push("");
    lines.push(`- **${icon} CI flake rate (30d):** ${pct}% (n=${n})${note}`);
    if (flake.oldest_record_at) {
      lines.push(`- Oldest record covered: ${flake.oldest_record_at.slice(0, 10)}`);
    }
    lines.push("");
    lines.push(
      "_A flake = same commit produced both ✅ and ❌ on different runs (or a rerun that " +
        "went from ❌ to ✅). Healthy: <1%, watch: 1–5%, broken: >5%._"
    );
    lines.push(`_${describeBehavioralAge("flake", flake)}._`);
    lines.push("");
  }

  // ── Agent PR outcomes (behavioral) ────────────────────────
  const apr = state.behavioral?.agent_pr;
  if (apr) {
    lines.push("## Agent PR outcomes (last 30 days)");
    lines.push("");
    if (apr.insufficient_data) {
      lines.push(
        `_Insufficient data: only ${apr.sample_size} agent PR${apr.sample_size === 1 ? "" : "s"} in window. Metrics will appear once n ≥ 5._`
      );
    } else {
      const acc = (apr.acceptance_rate_30d * 100).toFixed(0);
      const revPct =
        apr.revert_rate_30d != null ? `${(apr.revert_rate_30d * 100).toFixed(0)}%` : "—";
      const ttm = apr.median_time_to_merge_hours.toFixed(1);
      const htrPct =
        apr.human_touch_ratio != null ? `${(apr.human_touch_ratio * 100).toFixed(0)}%` : "—";
      const htrIcon =
        apr.human_touch_ratio == null
          ? "?"
          : apr.human_touch_ratio < 0.5
            ? "✅"
            : apr.human_touch_ratio < 0.75
              ? "⚠️"
              : "❌";
      const accIcon =
        apr.acceptance_rate_30d >= 0.8 ? "✅" : apr.acceptance_rate_30d >= 0.5 ? "⚠️" : "❌";
      // A null revert_rate_30d means detection was unavailable (shallow clone
      // or `git log` failure), not a measured 0% — never fold it into the
      // <= comparisons below, which would coerce null to 0 and render "✅".
      const revIcon =
        apr.revert_rate_30d == null
          ? "?"
          : apr.revert_rate_30d <= 0.05
            ? "✅"
            : apr.revert_rate_30d <= 0.15
              ? "⚠️"
              : "❌";
      lines.push(
        `- **${accIcon} Acceptance rate:** ${acc}% (${apr.merged_count} merged of ${apr.merged_count + apr.closed_unmerged_count} decided)`
      );
      lines.push(
        `- **${revIcon} Revert rate:** ${revPct} within 7 days of merge${apr.revert_detection_unavailable_reason ? ` (unverifiable — ${apr.revert_detection_unavailable_reason})` : ""}`
      );
      lines.push(`- **Median time-to-merge:** ${ttm}h`);
      lines.push(
        `- **${htrIcon} Human-touch ratio (L6 gate):** ${htrPct} of merged PRs had non-author commits${apr.human_touch_ratio == null ? " (unverifiable — no data)" : ` · window: 30d · n=${apr.merged_count}`}`
      );
      const reasonBreakdown = loadReasonBreakdown(cwd);
      if (reasonBreakdown) {
        const parts = Object.entries(reasonBreakdown.counts)
          .filter(([, count]) => count > 0)
          .map(([reason, count]) => `${reason}: ${count}`)
          .join(" · ");
        lines.push(`  - **Reason breakdown (30d, n=${reasonBreakdown.total}):** ${parts}`);
        lines.push(
          `  - _Inferred from commit-message text, CI status, and review-comment counts — directional signal, not ground truth._`
        );
      }
      lines.push(
        `- **Sample:** ${apr.sample_size} agent PR${apr.sample_size === 1 ? "" : "s"} (${apr.open_count} still open)`
      );
      if (apr.oldest_record_at) {
        lines.push(`- Oldest record covered: ${apr.oldest_record_at.slice(0, 10)}`);
      }
    }
    lines.push("");
    lines.push(
      "_Agent PR detection: has the `agent-authored` label, or branch starts with `agent-`/`worktree-agent-`/`fix/agent-`/`feat/agent-` — excluding bookkeeping/automation PRs (daily-audit, metrics, queue-telemetry, dependabot, automation)._"
    );
    lines.push(`_${describeBehavioralAge("agent_pr", apr)}._`);
    lines.push("");
  }

  // ── Agent evals (behavioral, frozen task suite) ──────────
  const evals = state.behavioral?.evals;
  if (evals) {
    const icon =
      evals.status === "green"
        ? "✅"
        : evals.status === "yellow"
          ? "⚠️"
          : evals.status === "red"
            ? "❌"
            : "·";
    const pct = (evals.passRate * 100).toFixed(0);
    const freshness = classifyEvalsReading(evals);
    lines.push("## Agent evals (last 30 days)");
    lines.push("");
    if (freshness.state === "stale") {
      // The number is real but describes a run that predates the window this
      // heading claims. Publishing it bare said "green" for 133 days after the
      // suite stopped running (#4199).
      const age = freshness.ageDays === null ? "an unknown time" : `${freshness.ageDays} days`;
      const when =
        freshness.lastRun === null ? "an unrecorded date" : freshness.lastRun.slice(0, 10);
      lines.push(
        `_**Stale — no eval run in this window.** The suite last ran ${age} ago (${when}); the figures below are that run's, not a current measurement._`
      );
      lines.push("");
      lines.push(`- Pass rate at last run: ${pct}% (n=${evals.n})`);
    } else if (freshness.state === "never-run") {
      lines.push(
        "_The eval suite has never run — no rows recorded. This is an absence of measurement, not a 0% score._"
      );
    } else if (evals.status === "unknown") {
      lines.push(
        `_Insufficient data: only ${evals.n} run${evals.n === 1 ? "" : "s"} in window. Status appears once n ≥ 3._`
      );
    } else {
      lines.push(`- **${icon} Pass rate:** ${pct}% (n=${evals.n})`);
      lines.push(`- **Median score:** ${evals.medianScore.toFixed(2)} of 1.00`);
      if (evals.medianCostUsd !== null)
        lines.push(`- **Median cost:** $${evals.medianCostUsd.toFixed(2)} per run`);
      if (evals.medianTurns !== null) lines.push(`- **Median turns:** ${evals.medianTurns}`);
      if (Object.keys(evals.perModel ?? {}).length > 1) {
        lines.push("");
        lines.push("By model:");
        for (const [model, m] of Object.entries(evals.perModel)) {
          lines.push(
            `- \`${model}\`: ${(m.passRate * 100).toFixed(0)}% (n=${m.n}, score ${m.medianScore.toFixed(2)})`
          );
        }
      }
    }
    lines.push("");
    lines.push(
      "_Frozen task fixtures under `plugins/acmm/scripts/evals/tasks/`. Status: ≥80% pass = green, ≥50% = yellow, else red. Add tasks or run via `node plugins/acmm/scripts/evals/index.js`._"
    );
    lines.push("");
  }

  // ── Cold start (behavioral, last weekly measurement) ─────
  if (coldStart) {
    const score = scoreColdStart(coldStart);
    const icon = { healthy: "✅", watch: "⚠️", broken: "❌", unknown: "·" }[score];
    const measured = coldStart.ts ? coldStart.ts.slice(0, 10) : "unknown date";
    lines.push("## Cold start");
    lines.push("");
    lines.push(
      `_Last measured ${measured}${coldStart.commit ? ` at \`${coldStart.commit.slice(0, 7)}\`` : ""}._`
    );
    lines.push("");
    lines.push(
      `- **${icon} Total:** ${formatSeconds(coldStart.total_seconds)} (clone → green tests)`
    );
    lines.push(`  - install: ${formatSeconds(coldStart.install_seconds)}`);
    lines.push(
      `  - test: ${formatSeconds(coldStart.test_seconds)} ${coldStart.test_passed ? "✓" : "✗ FAILED"}`
    );
    lines.push("");
    lines.push(
      "_Healthy: <5min · Watch: 5–15min · Broken: >15min or test failed. Measured weekly on a clean GitHub Actions runner with no caches._"
    );
    lines.push("");
  }

  // ── Cross-cutting overlay ─────────────────────────────────
  lines.push("## Cross-cutting overlay");
  lines.push("");
  lines.push(
    `- **Learning & feedback:** ${computation.crossCutting.learning.met}/${computation.crossCutting.learning.total}`
  );
  lines.push(
    `- **Traceability & audit:** ${computation.crossCutting.traceability.met}/${computation.crossCutting.traceability.total}`
  );
  lines.push("");

  // ── Per-level criteria detail ─────────────────────────────
  for (const level of [0, 2, 3, 4, 5, 6]) {
    const levelCriteria = criteria.filter((c) => c.level === level);
    if (levelCriteria.length === 0) continue;
    const det = levelCriteria.filter((c) => detectedSet.has(c.id)).length;

    const status =
      level === 0
        ? `(prerequisite, ${det}/${levelCriteria.length})`
        : computation.level >= level
          ? `✓ achieved (${det}/${levelCriteria.length})`
          : `✗ gaps (${det}/${levelCriteria.length})`;
    lines.push(`## Level ${level} ${status}`);
    lines.push("");
    for (const c of levelCriteria) {
      const mark = detectedSet.has(c.id) ? "✓" : "✗";
      const patterns = Array.isArray(c.detection.pattern)
        ? c.detection.pattern
        : [c.detection.pattern];

      lines.push(`- **${mark} \`${c.id}\`** \`${c.source}\` \`${c.category}\` — ${c.name}`);
      lines.push(`  _${c.description}_`);
      lines.push(`  Detection (${c.detection.type}): ${detectionText(c, patterns)}`);
    }
    lines.push("");
  }

  // ── Missing-for-next-level (actionable) ───────────────────
  if (confirmedGaps.length > 0) {
    lines.push(`## Next-level gaps (${confirmedGaps.length})`);
    lines.push("");
    lines.push(
      `To advance from L${computation.level} → L${computation.level + 1}, close ≥70% of the criteria below.`
    );
    lines.push("");
    for (const c of confirmedGaps) {
      const patterns = Array.isArray(c.detection.pattern)
        ? c.detection.pattern
        : [c.detection.pattern];
      lines.push(`- **\`${c.id}\`** — ${c.name}`);
      lines.push(`  ${c.description}`);
      lines.push(`  _Detection:_ ${detectionText(c, patterns)}`);
    }
    lines.push("");
  }
  pushStatusUnknown("##");

  // ── Trend ─────────────────────────────────────────────────
  if (state.history.length > 0) {
    lines.push("## Trend");
    lines.push("");
    lines.push("| Date | Level | Detected |");
    lines.push("|---|---|---|");
    for (const h of state.history.slice(-10)) {
      const det = h.detected ?? h.passed; // back-compat with old history shape
      const tot = h.total;
      lines.push(`| ${h.date} | L${h.level} | ${det}/${tot} |`);
    }
    lines.push("");
  }

  const out = join(cwd, ".claude/acmm/report.md");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, lines.join("\n"), "utf-8");
  return out;
}

/**
 * Derive a one-line remediation hint from a criterion's detection patterns.
 * The criterion passes if ANY listed path exists, so we suggest creating the
 * first (canonical) one.
 *
 * @param {string[]} patterns
 * @returns {string}
 */
function remediationHint(patterns) {
  const canonical = patterns[0];
  // Handle grep-type patterns (objects with { file, contains })
  if (typeof canonical !== "string") {
    const file = canonical.file || JSON.stringify(canonical);
    return `ensure \`${file}\` exists with matching content`;
  }
  const isDir = canonical.endsWith("/");
  const action = isDir ? `mkdir -p ${canonical}` : `touch ${canonical}`;
  if (patterns.length === 1) return `\`${action}\``;
  return `\`${action}\` (or any of: ${patterns
    .slice(1)
    .map((p) => (typeof p === "string" ? `\`${p}\`` : `\`${p.file || JSON.stringify(p)}\``))
    .join(", ")})`;
}

/**
 * Detection text for a criterion: check() label for check-type, patterns otherwise.
 * @param {{ detection: { type: string }, check?: Function }} c
 * @param {Array<string | {file: string}>} patterns
 * @returns {string}
 */
function formatPattern(p) {
  if (typeof p === "string") return `\`${p}\``;
  if (p && typeof p === "object") {
    const file = p.file || JSON.stringify(p);
    return p.contains ? `\`${file}\` (contains \`${p.contains}\`)` : `\`${file}\``;
  }
  return `\`${String(p)}\``;
}

function detectionText(c, patterns) {
  return isCheckCriterion(c)
    ? checkDetectionLabel(c)
    : patterns.map((p) => formatPattern(p)).join(" · ");
}

/**
 * Format a duration in seconds as `Nm Ss` (or just `Ns` under a minute).
 * @param {number} seconds
 */
function formatSeconds(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem === 0 ? `${m}m` : `${m}m ${rem}s`;
}
