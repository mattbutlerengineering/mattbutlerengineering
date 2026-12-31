import { humanizeKey, sensorLabel } from "./sensor-labels.js";

/** Per-size-tier PR stats — `scripts/collect-queue-efficiency.mjs`'s `distribution` map. */
export interface QueueEfficiencyTierStats {
  readonly count: number;
  readonly avg_commits: number;
  readonly avg_ttm_hours: number;
}

/** The recorded daily scores' normal level — null until enough history exists. */
export interface QueueEfficiencyBaseline {
  readonly composite_median: number | null;
  readonly days_sampled: number;
  readonly fps_median: number | null;
}

/**
 * `queueEfficiency` sensor entry shape — see
 * `scripts/collect-queue-efficiency.mjs` (collector) and
 * `scripts/sensors-registry.mjs:717-764` (registry entry).
 */
export interface QueueEfficiencySensor {
  readonly available: boolean;
  readonly composite?: number;
  readonly sub_metrics?: {
    readonly issues_merged: number;
    readonly first_pass_success_rate: number;
    readonly median_time_to_merge_hours: number;
    readonly median_rework_cycles: number;
    readonly cost_per_issue_usd: number;
    readonly cost_coverage_n?: number;
    readonly review_coverage: number | null;
  };
  readonly distribution?: Record<string, QueueEfficiencyTierStats>;
  readonly baseline?: QueueEfficiencyBaseline | null;
}

/**
 * `reviewBurden` sensor entry shape — see `scripts/sensors-registry.mjs`'s
 * `reviewBurden` registry entry, which reads the newest row of the
 * review-burden metric (written by `scripts/acmm/review-burden-metrics.js`).
 * `available` is `false` whenever that file is missing or empty, which is
 * exactly the state #5530 exists to make visible rather than silent.
 */
export interface ReviewBurdenSensor {
  readonly available: boolean;
  readonly collected_at?: string | null;
  readonly window_days?: number | null;
  readonly total_closed_prs?: number;
  readonly total_reviewers?: number;
  readonly total_reviews?: number;
  readonly overall_rubber_stamp_ratio?: number;
  readonly overall_approvals?: number;
  readonly overall_rubber_stamps?: number;
  /**
   * Why the counts are what they are (#5619) — `"measured"`,
   * `"no-formal-review-stage"`, `"no-prs-sampled"`, or `"unknown"` for an
   * entry written before the collector recorded a reason.
   */
  readonly review_coverage?: string;
  readonly no_formal_review_stage?: boolean;
}

/** Per-category merge/close counts, per `prCategoryMetrics.by_category[key]`. */
export interface PrCategoryStats {
  readonly merged: number;
  readonly closed_without_merge: number;
  readonly acceptance_rate: number;
}

/**
 * `prCategoryMetrics` sensor entry shape — see `scripts/sensors-registry.mjs`'s
 * `prCategoryMetrics` registry entry `collect()`, which calls
 * `scripts/collect-pr-metrics.mjs`'s `computePrCategoryMetrics()`. The
 * `by_category` key set (`tier:sensitive`, `tier:trivial`, `priority:critical`,
 * `dependencies`, etc.) is sensor-defined and can shift — never hardcode it.
 */
export interface PrCategoryMetrics {
  readonly available: boolean;
  /** True when some of the window's PRs couldn't be read; no counts then. */
  readonly partial?: boolean;
  readonly window_days?: number;
  readonly total_prs?: number;
  readonly total_merged?: number;
  readonly total_closed_without_merge?: number;
  readonly by_category?: Record<string, PrCategoryStats>;
}

/** A single failing ACMM behavioral gate, per `state.computation.behavioralGates`. */
export interface AcmmFailingGate {
  readonly name: string;
  readonly description: string;
  readonly value: number | null;
  readonly threshold: number | null;
  readonly direction: string | null;
}

/**
 * `acmm` sensor entry shape — see `scripts/sensors-registry.mjs`'s `acmm`
 * registry entry `collect()`, which reads `.claude/acmm/state.json`.
 */
export interface AcmmSensor {
  readonly available: boolean;
  readonly level?: number | null;
  readonly level_name?: string | null;
  readonly criteria_met?: number;
  readonly criteria_total?: number;
  readonly last_run?: string | null;
  readonly capped?: boolean;
  readonly failing_gates?: readonly AcmmFailingGate[];
}

/**
 * `productionHealth` sensor entry shape — see `scripts/sensors-registry.mjs`'s
 * `productionHealth` registry entry (#9525), which reads the newest snapshot
 * written by `.github/workflows/production-feedback.yml`.
 */
export interface ProductionHealthSensor {
  readonly available: boolean;
  readonly collected_at?: string | null;
  readonly endpoints?: ReadonlyArray<{
    readonly name?: string;
    readonly status?: string;
    readonly http_code?: number | null;
    readonly latency_ms?: number | null;
  }>;
}

/**
 * `sentryErrors` sensor entry shape — see `scripts/sensors-registry.mjs`'s
 * `sentryErrors` registry entry, which reads the newest row appended by
 * `.github/workflows/sentry-error-counts.yml`, plus `previous` — the row before
 * it — once a second collection exists. `errors` is the error-event total over
 * `window_days` days.
 */
export interface SentryErrorsSensor {
  readonly available: boolean;
  readonly reason?: string;
  readonly collected_at?: string | null;
  readonly window_days?: number | null;
  readonly projects?: ReadonlyArray<{ readonly project?: string; readonly errors?: number }>;
  readonly previous?: {
    readonly collected_at?: string | null;
    readonly projects?: ReadonlyArray<{ readonly project?: string; readonly errors?: number }>;
  };
}

/**
 * Matches `buildReport()`'s output in `scripts/build-sensor-report.mjs`
 * exactly. `sensors` is a dynamic map keyed by each registry entry's
 * `reportKey` (or `id`) — only `queueEfficiency`, `reviewBurden`, and `acmm`
 * are typed here since they're the entries this page renders dedicated
 * panels for; every other entry is read defensively as `unknown` via
 * `normalizeSensorReport` below.
 */
export interface SensorReport {
  readonly generated_at: string;
  readonly period?: {
    readonly start: string;
    readonly end: string;
  };
  readonly sensors: Record<string, unknown> & {
    readonly queueEfficiency?: QueueEfficiencySensor;
    readonly reviewBurden?: ReviewBurdenSensor;
    readonly productionHealth?: ProductionHealthSensor;
    readonly sentryErrors?: SentryErrorsSensor;
    readonly acmm?: AcmmSensor;
    readonly prCategoryMetrics?: PrCategoryMetrics;
  };
  readonly thresholds?: Record<string, number>;
  readonly regressions: readonly unknown[];
  readonly summary: {
    readonly sensors_available: number;
    readonly sensors_total: number;
    readonly regressions_detected: number;
    readonly status?: string;
  };
}

export {
  formatSensorStatus,
  getSensorVariant,
  formatPercent,
  formatTimestamp,
} from "../utils/formatters.js";

// --- Defensive normalization (#3659 follow-up) ---
//
// scripts/sensor-report.mjs (#3659) writes apps/marketing/public/sensor-report.json
// from a different report builder (scripts/build-sensor-report.mjs) whose
// field names don't match `SensorReport` above 1:1 (e.g. `ci` -> `ciHealth`,
// `timestamp` -> `generated_at`). #3660 is the tracked issue for migrating
// this page to that schema as its single source of truth. Until then,
// `normalizeSensorReport` reads whichever shape actually arrives — old
// `SensorReport`, the newer buildReport() shape, or a malformed/empty
// response — without ever throwing, so a schema mismatch degrades to a
// placeholder instead of crashing the page.

/** Safe view model for the queueEfficiency panel — null/empty fields when unavailable. */
export interface QueueEfficiencyMetrics {
  readonly available: boolean;
  readonly composite: number | null;
  readonly firstPassSuccessRate: number | null;
  readonly costPerIssue: number | null;
  /** Count of PRs with a matched cost row; 0 means spend is not instrumented. Null when absent. */
  readonly costCoverage: number | null;
  readonly medianTimeToMergeHours: number | null;
  readonly distribution: ReadonlyArray<readonly [string, number]>;
}

/** Safe view model for the reviewBurden panel — null fields when unavailable. */
export interface ReviewBurdenMetrics {
  readonly available: boolean;
  readonly collectedAt: string | null;
  readonly windowDays: number | null;
  readonly totalClosedPrs: number | null;
  readonly totalReviewers: number | null;
  readonly totalReviews: number | null;
  readonly rubberStampRatio: number | null;
  /** See `ReviewBurdenSensor.review_coverage`. Null when the sensor is absent. */
  readonly reviewCoverage: string | null;
  /**
   * True only when the collector explicitly recorded that PRs were sampled and
   * none carried a formal review. Never inferred from zero counts — a zero of
   * unrecorded cause stays unclassified (#5619).
   */
  readonly noFormalReviewStage: boolean;
}

/** Safe view model for the productionHealth panel — empty when unavailable. */
export interface ProductionHealthMetrics {
  readonly available: boolean;
  readonly collectedAt: string | null;
  readonly endpoints: ReadonlyArray<{
    readonly name: string;
    readonly status: string;
    readonly httpCode: number | null;
    readonly latencyMs: number | null;
  }>;
  readonly healthyCount: number;
}

/**
 * The registry's reason when no row exists. Other sensors return the same code
 * for their own summaries, so its wording stays out of the shared
 * `SENSOR_GAP_EXPLANATIONS` map.
 */
const SENTRY_SUMMARY_MISSING = "summary_missing";
const SENTRY_SUMMARY_MISSING_EXPLANATION =
  "Needs a row from the daily Sentry error counts workflow; this report found none.";

/** One Sentry project's error-event total over the collection window. */
export type SentryErrorProject = {
  readonly project: string;
  readonly errors: number;
  /**
   * Signed change in errors since the previous collection, matched by project.
   * Null when there is no previous collection or it did not list the project,
   * so a new project is never read as a change from zero.
   */
  readonly change: number | null;
};

/** Safe view model for the Sentry errors panel — empty when unavailable. */
export interface SentryErrorsMetrics {
  readonly available: boolean;
  /** Why the sensor has no data, when it said. Null when available or unexplained. */
  readonly unavailableReason: string | null;
  readonly collectedAt: string | null;
  /** Days of events each count covers. */
  readonly windowDays: number | null;
  readonly projects: ReadonlyArray<SentryErrorProject>;
  /** When the previous collection ran; null without one. */
  readonly previousCollectedAt: string | null;
}

/**
 * A category's acceptance rate is only trustworthy once enough PRs have been
 * decided — below this, `merged: 0, closed_without_merge: 1` (n=1) renders as
 * a flat 0%/100% that overstates confidence at that sample size (#5901). Matches
 * the "keep AI-health pages honest" theme `reviewBurden.noFormalReviewStage`
 * already applies: a judgment the normalizer makes once, not left to the panel.
 */
const PR_CATEGORY_LOW_SAMPLE_THRESHOLD = 5;

/** Safe per-category view-model entry for the prCategoryBreakdown panel. */
export interface PrCategoryBreakdownStats {
  readonly merged: number | null;
  readonly closedWithoutMerge: number | null;
  readonly acceptanceRate: number | null;
  /** `merged + closedWithoutMerge`. Null when either input isn't a valid number. */
  readonly totalDecided: number | null;
  /**
   * True when `totalDecided` is below `PR_CATEGORY_LOW_SAMPLE_THRESHOLD`, OR
   * when `totalDecided` itself couldn't be determined — an unknown sample
   * size is never presented as reliable either (#5901).
   */
  readonly lowSample: boolean;
}

/** Safe view model for the prCategoryBreakdown panel — null/empty fields when unavailable. */
export interface PrCategoryBreakdownMetrics {
  readonly available: boolean;
  readonly partial: boolean;
  readonly windowDays: number | null;
  readonly totalPrs: number | null;
  readonly totalMerged: number | null;
  readonly totalClosedWithoutMerge: number | null;
  readonly byCategory: ReadonlyArray<readonly [string, PrCategoryBreakdownStats]>;
}

/** Safe view model for the acmm panel — null/empty fields when unavailable. */
export interface AcmmMetrics {
  readonly available: boolean;
  readonly level: number | null;
  readonly levelName: string | null;
  readonly criteriaMet: number | null;
  readonly criteriaTotal: number | null;
  readonly lastRun: string | null;
  readonly capped: boolean;
  readonly failingGates: ReadonlyArray<AcmmFailingGate>;
}

/**
 * Every report field `normalizeSensorReport` reads for the key-metric stats.
 * apps/marketing/src/data/ai-health-reader-contract.test.ts asserts each one is
 * emitted by buildReport() / the sensor collectors, so a renamed or invented
 * field fails a test instead of rendering a permanent "—".
 */
export const AI_HEALTH_READ_FIELDS = {
  summary: ["sensors_available", "sensors_total"],
  sensors: {
    ciHealth: ["pass_rate_pct", "passed", "failed"],
    prMetrics: ["latest"],
    issues: ["queue_depth", "open"],
  },
} as const;

/** Safe view model for AiHealthPage — every field is null/empty on a miss. */
export interface HealthMetrics {
  readonly timestamp: string | null;
  readonly ciPassRate: number | null;
  readonly ciPassed: number | null;
  readonly ciFailed: number | null;
  readonly prsMerged: number | null;
  /** Date (YYYY-MM-DD) of the prMetrics snapshot behind `prsMerged`; it updates weekly, not daily. */
  readonly prMetricsAsOf: string | null;
  readonly issuesReady: number | null;
  readonly issuesOpen: number | null;
  readonly sensorsAvailable: number | null;
  readonly sensorsTotal: number | null;
  readonly sensorEntries: ReadonlyArray<readonly [string, Record<string, unknown>]>;
  readonly regressions: readonly Regression[];
  readonly queueEfficiency: QueueEfficiencyMetrics;
  readonly reviewBurden: ReviewBurdenMetrics;
  readonly productionHealth: ProductionHealthMetrics;
  readonly sentryErrors: SentryErrorsMetrics;
  readonly acmm: AcmmMetrics;
  readonly prCategoryBreakdown: PrCategoryBreakdownMetrics;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function formatRegressionLabel(regression: unknown): string {
  if (typeof regression === "string") return regression;
  const r = asRecord(regression);
  const sensor = readString(r.sensor);
  const metric = readString(r.metric);
  return sensor && metric
    ? `${sensorLabel(sensor)} · ${humanizeKey(metric)}`
    : JSON.stringify(regression);
}

const formatRegressionNumber = (value: number) =>
  Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 3 });

const signed = (value: number) =>
  `${value < 0 ? "−" : value > 0 ? "+" : ""}${formatRegressionNumber(value)}`;

/** The values behind a regression; a value the report lacks is left out, never zeroed. */
function formatRegressionDetail(regression: unknown): string | null {
  const r = asRecord(regression);
  const current = readNumber(r.current);
  const previous = readNumber(r.previous);
  const baseline = readNumber(r.baseline);
  const delta = readNumber(r.delta);
  const severity = readString(r.severity);
  const plain = (value: number) => (value < 0 ? signed(value) : formatRegressionNumber(value));
  const parts = [
    current == null ? null : `now ${plain(current)}`,
    previous == null ? null : `was ${plain(previous)}`,
    baseline == null ? null : `normally ${plain(baseline)}`,
    delta == null ? null : `change ${signed(delta)}`,
    severity == null ? null : `${severity} severity`,
  ].filter((part) => part != null);
  if (parts.length === 0) return null;
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One active regression: its name and the numbers behind it. */
export interface Regression {
  readonly label: string;
  readonly detail: string | null;
}

/** Extracts the safe view model for the queueEfficiency panel from the raw sensor entry. */
function normalizeQueueEfficiency(sensors: Record<string, unknown>): QueueEfficiencyMetrics {
  const queueEfficiency = asRecord(sensors.queueEfficiency);
  const subMetrics = asRecord(queueEfficiency.sub_metrics);
  const distribution = asRecord(queueEfficiency.distribution);

  return {
    available: queueEfficiency.available === true,
    composite: readNumber(queueEfficiency.composite),
    firstPassSuccessRate: readNumber(subMetrics.first_pass_success_rate),
    costPerIssue: readNumber(subMetrics.cost_per_issue_usd),
    costCoverage: readNumber(subMetrics.cost_coverage_n),
    medianTimeToMergeHours: readNumber(subMetrics.median_time_to_merge_hours),
    distribution: sortSizeTiers(
      Object.entries(distribution).map(
        ([tier, stats]) => [tier, readNumber(asRecord(stats).count) ?? 0] as const
      )
    ),
  };
}

const SIZE_TIER_ORDER = ["xs", "s", "m", "l", "xl"];

/** Orders size tiers xs..xl; unknown tiers keep their input order after the known ones. */
function sortSizeTiers(
  entries: ReadonlyArray<readonly [string, number]>
): ReadonlyArray<readonly [string, number]> {
  const rank = (tier: string) => {
    const i = SIZE_TIER_ORDER.indexOf(tier.replace(/^size:/, ""));
    return i === -1 ? SIZE_TIER_ORDER.length : i;
  };
  return [...entries].sort((a, b) => rank(a[0]) - rank(b[0]));
}

/** Extracts the safe view model for the reviewBurden panel from the raw sensor entry. */
function normalizeReviewBurden(sensors: Record<string, unknown>): ReviewBurdenMetrics {
  const reviewBurden = asRecord(sensors.reviewBurden);

  return {
    available: reviewBurden.available === true,
    collectedAt: readString(reviewBurden.collected_at),
    windowDays: readNumber(reviewBurden.window_days),
    totalClosedPrs: readNumber(reviewBurden.total_closed_prs),
    totalReviewers: readNumber(reviewBurden.total_reviewers),
    totalReviews: readNumber(reviewBurden.total_reviews),
    // No approvals means no ratio; the sensor's 0 is a filler (#14085).
    rubberStampRatio:
      (readNumber(reviewBurden.overall_approvals) ?? 0) > 0
        ? readNumber(reviewBurden.overall_rubber_stamp_ratio)
        : null,
    reviewCoverage: readString(reviewBurden.review_coverage),
    noFormalReviewStage: reviewBurden.no_formal_review_stage === true,
  };
}

/** Extracts the safe view model for the productionHealth panel from the raw sensor entry. */
function normalizeProductionHealth(sensors: Record<string, unknown>): ProductionHealthMetrics {
  const productionHealth = asRecord(sensors.productionHealth);
  const rawEndpoints = Array.isArray(productionHealth.endpoints) ? productionHealth.endpoints : [];
  const endpoints = rawEndpoints.flatMap((raw) => {
    const e = asRecord(raw);
    const name = readString(e.name);
    const status = readString(e.status);
    return name && status
      ? [{ name, status, httpCode: readNumber(e.http_code), latencyMs: readNumber(e.latency_ms) }]
      : [];
  });

  return {
    available: productionHealth.available === true,
    collectedAt: readString(productionHealth.collected_at),
    endpoints,
    healthyCount: endpoints.filter((e) => e.status === "healthy").length,
  };
}

/** A timestamp string only when it parses; formatting an unparseable one throws at render. */
function readInstant(value: unknown): string | null {
  const text = readString(value);
  return text != null && !Number.isNaN(Date.parse(text)) ? text : null;
}

/** Reads `{ project, errors }` rows, dropping any without a name or a finite count. */
function readSentryProjects(value: unknown): ReadonlyArray<{ project: string; errors: number }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const row = asRecord(entry);
    const project = readString(row.project);
    const errors = readNumber(row.errors);
    return project != null && errors != null && Number.isFinite(errors)
      ? [{ project, errors }]
      : [];
  });
}

/** Extracts the safe view model for the Sentry errors panel from the raw sensor entry. */
function normalizeSentryErrors(sensors: Record<string, unknown>): SentryErrorsMetrics {
  const sentry = asRecord(sensors.sentryErrors);
  const available = sentry.available === true;
  const previous = asRecord(sentry.previous);
  const previousByProject = new Map(
    readSentryProjects(previous.projects).map(({ project, errors }) => [project, errors])
  );
  const hasPrevious = previousByProject.size > 0;

  return {
    available,
    unavailableReason: available
      ? null
      : sentry.reason === SENTRY_SUMMARY_MISSING
        ? SENTRY_SUMMARY_MISSING_EXPLANATION
        : describeSensorGap(sentry),
    collectedAt: readInstant(sentry.collected_at),
    windowDays: readNumber(sentry.window_days),
    projects: readSentryProjects(sentry.projects).map(({ project, errors }) => ({
      project,
      errors,
      change:
        hasPrevious && previousByProject.has(project)
          ? errors - previousByProject.get(project)!
          : null,
    })),
    previousCollectedAt: hasPrevious ? readInstant(previous.collected_at) : null,
  };
}

/** Extracts the safe view model for a single by_category entry from the raw sensor entry. */
function normalizePrCategoryStats(stats: unknown): PrCategoryBreakdownStats {
  const s = asRecord(stats);
  const merged = readNumber(s.merged);
  const closedWithoutMerge = readNumber(s.closed_without_merge);
  const totalDecided =
    merged !== null && closedWithoutMerge !== null ? merged + closedWithoutMerge : null;

  return {
    merged,
    closedWithoutMerge,
    acceptanceRate: readNumber(s.acceptance_rate),
    totalDecided,
    lowSample: totalDecided === null || totalDecided < PR_CATEGORY_LOW_SAMPLE_THRESHOLD,
  };
}

/** Extracts the safe view model for the prCategoryBreakdown panel from the raw sensor entry. */
function normalizePrCategoryMetrics(sensors: Record<string, unknown>): PrCategoryBreakdownMetrics {
  const prCategoryMetrics = asRecord(sensors.prCategoryMetrics);
  const byCategory = asRecord(prCategoryMetrics.by_category);

  return {
    available: prCategoryMetrics.available === true,
    partial: prCategoryMetrics.partial === true,
    windowDays: readNumber(prCategoryMetrics.window_days),
    totalPrs: readNumber(prCategoryMetrics.total_prs),
    totalMerged: readNumber(prCategoryMetrics.total_merged),
    totalClosedWithoutMerge: readNumber(prCategoryMetrics.total_closed_without_merge),
    byCategory: Object.entries(byCategory).map(
      ([category, stats]) => [category, normalizePrCategoryStats(stats)] as const
    ),
  };
}

function normalizeFailingGate(gate: unknown): AcmmFailingGate {
  const g = asRecord(gate);
  return {
    name: readString(g.name) ?? "",
    description: readString(g.description) ?? "",
    value: readNumber(g.value),
    threshold: readNumber(g.threshold),
    direction: readString(g.direction),
  };
}

/** Extracts the safe view model for the acmm panel from the raw sensor entry. */
function normalizeAcmm(sensors: Record<string, unknown>): AcmmMetrics {
  const acmm = asRecord(sensors.acmm);
  const failingGates = Array.isArray(acmm.failing_gates) ? acmm.failing_gates : [];

  return {
    available: acmm.available === true,
    level: readNumber(acmm.level),
    levelName: readString(acmm.level_name),
    criteriaMet: readNumber(acmm.criteria_met),
    criteriaTotal: readNumber(acmm.criteria_total),
    lastRun: readString(acmm.last_run),
    capped: acmm.capped === true,
    failingGates: failingGates.map(normalizeFailingGate),
  };
}

/** Owner-readable causes for the stable reason/state codes collectors write (#7581). */
const SENSOR_GAP_EXPLANATIONS: Readonly<Record<string, string>> = {
  ccusage_unavailable:
    "Needs local Claude Code session logs via ccusage; scheduled CI runs do not have them.",
  no_ccusage_data:
    "ccusage ran, but returned no Claude Code session usage rows for this environment.",
  inventory_missing:
    "Needs .audit-state/inventory.json, which only a local /site-audit run writes; scheduled runs never have it.",
  "report-missing":
    "Needs reports/mutation/mutation.json, which only the Mutation Testing workflow produces; this run had no report.",
  no_resolvable_runs:
    "E2E runs were found, but their commits are not present in this checkout, so they could not be classified.",
  no_runs: "No E2E Tests runs were returned (the workflow runs on pull requests, not main pushes).",
  no_non_frontend_runs:
    "Every recent E2E run touched frontend paths, so there is nothing to measure.",
  no_suite_runs: "Recent E2E runs all skipped every suite job, so there is nothing to measure.",
  no_classifiable_runs:
    "E2E runs were found, but their job results could not be fetched, so they could not be classified.",
  no_activity_in_window: "No data this window: no agent runs were recorded in the last 7 days.",
  usage_not_recorded:
    "Usage not recorded: queue telemetry has rows from the last 7 days, but none carries tokens or cost.",
  usage_mostly_missing:
    "Usage mostly missing: more than half of the queue runs recorded in the last 7 days carry no tokens or cost.",
  queue_telemetry_unreadable:
    "Broken instrumentation: queue telemetry could not be read, so queue usage is unknown.",
};

/** Why a sensor is unavailable, or null when it is available or gave no reason. */
export function describeSensorGap(sensor: Record<string, unknown>): string | null {
  if (sensor.available === true) return null;
  const code = readString(sensor.reason) ?? readString(sensor.state);
  if (code != null) return SENSOR_GAP_EXPLANATIONS[code] ?? code;
  return readString(sensor.error);
}

const NO_DOLLAR_COST_NOTE =
  "No dollar cost recorded this window (queue workers record tokens without dollar cost; local agent runs write spend separately).";

/** What an Available agent cost row lacks, or null when nothing is missing. */
function describeAgentCostGaps(sensor: Record<string, unknown>): string | null {
  if (sensor.queue_telemetry_unreadable === true) {
    return SENSOR_GAP_EXPLANATIONS.queue_telemetry_unreadable!;
  }
  const queue = asRecord(sensor.queue);
  const noDollarCost =
    readNumber(sensor.spend_7d_usd) === 0 && readNumber(queue.cost_7d_usd) == null;
  const missing =
    readNumber(queue.sessions_without_usage_7d) ??
    readNumber(sensor.queue_rows_without_usage_7d) ??
    0;
  const total = readNumber(sensor.queue_rows_7d) ?? (readNumber(queue.sessions_7d) ?? 0) + missing;
  const gaps = [
    ...(noDollarCost ? [NO_DOLLAR_COST_NOTE] : []),
    ...(missing > 0
      ? [
          `${missing} of ${total} queue telemetry rows from the last 7 days carry no tokens or cost.`,
        ]
      : []),
  ];
  return gaps.length > 0 ? gaps.join(" ") : null;
}

/**
 * The line under a sensor row: why it is unavailable, or what an available one
 * lacks. Agent cost stays Available on token-only activity and says so, which
 * keeps it consistent with the Cost / Issue card (#12037, #14123).
 */
export function describeSensorNote(key: string, sensor: Record<string, unknown>): string | null {
  return key === "agentCost" && sensor.available === true
    ? describeAgentCostGaps(sensor)
    : describeSensorGap(sensor);
}

/** Backfills a reason when an unavailable ccusageCost entry predates reason codes (#13094). */
function reconcileSensor(key: string, sensor: Record<string, unknown>): Record<string, unknown> {
  if (key === "ccusageCost" && sensor.available === false && describeSensorGap(sensor) == null) {
    return { ...sensor, reason: "ccusage_unavailable" };
  }
  return sensor;
}

/** Normalizes a fetched sensor report (buildReport() shape) into safe display values. */
export function normalizeSensorReport(report: unknown): HealthMetrics {
  const raw = asRecord(report);
  const sensors = asRecord(raw.sensors);
  const summary = asRecord(raw.summary);
  const ciHealth = asRecord(sensors.ciHealth);
  const prMetrics = asRecord(sensors.prMetrics);
  const prMetricsLatest = asRecord(prMetrics.latest);
  const issues = asRecord(sensors.issues);
  const regressions = Array.isArray(raw.regressions) ? raw.regressions : [];

  const sensorEntries = Object.entries(sensors).map(
    ([key, value]) => [key, reconcileSensor(key, asRecord(value))] as const
  );
  return {
    timestamp: readString(raw.timestamp) ?? readString(raw.generated_at),
    ciPassRate: readNumber(ciHealth.pass_rate_pct),
    ciPassed: readNumber(ciHealth.passed),
    ciFailed: readNumber(ciHealth.failed),
    prsMerged: readNumber(prMetricsLatest.merged),
    prMetricsAsOf: readString(prMetricsLatest.date),
    issuesReady: readNumber(issues.queue_depth),
    issuesOpen: readNumber(issues.open),
    sensorsAvailable: readNumber(summary.sensors_available),
    sensorsTotal: readNumber(summary.sensors_total),
    sensorEntries,
    regressions: regressions.map((regression) => ({
      label: formatRegressionLabel(regression),
      detail: formatRegressionDetail(regression),
    })),
    queueEfficiency: normalizeQueueEfficiency(sensors),
    reviewBurden: normalizeReviewBurden(sensors),
    productionHealth: normalizeProductionHealth(sensors),
    sentryErrors: normalizeSentryErrors(sensors),
    acmm: normalizeAcmm(sensors),
    prCategoryBreakdown: normalizePrCategoryMetrics(sensors),
  };
}
