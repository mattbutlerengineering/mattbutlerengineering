import { humanizeKey, sensorLabel } from "./sensor-labels.js";

/** Per-size-tier PR stats — `scripts/collect-queue-efficiency.mjs`'s `distribution` map. */
export interface QueueEfficiencyTierStats {
  readonly count: number;
  readonly avg_commits: number;
  readonly avg_ttm_hours: number;
}

/** Rolling 3-week baseline for the composite score — null until enough history exists. */
export interface QueueEfficiencyBaseline {
  readonly composite_median: number | null;
  readonly weeks_sampled: number;
  readonly fps_median: number | null;
  readonly ttm_median: number | null;
  readonly cost_per_issue_median: number | null;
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
 * `lighthouse` sensor entry shape — see `scripts/sensors-registry.mjs`'s
 * `lighthouse` registry entry, which reads the newest summary row written by
 * `.github/workflows/lighthouse.yml`, plus `previous` — the row before it —
 * once a second collection exists (#10350); with one row, nothing can state a trend.
 * Scores are 0–1; a category Lighthouse could not score is absent.
 */
export interface LighthouseSensor {
  readonly available: boolean;
  readonly reason?: string;
  readonly surface_count?: number;
  readonly scored_count?: number;
  readonly surfaces?: ReadonlyArray<{
    readonly url?: string;
    readonly scores?: Readonly<Record<string, number>>;
    readonly last_audit?: string | null;
  }>;
  readonly previous?: {
    readonly collected_on?: string | null;
    readonly surfaces?: ReadonlyArray<{
      readonly url?: string;
      readonly scores?: Readonly<Record<string, number>>;
    }>;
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
    readonly lighthouse?: LighthouseSensor;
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
 * The four categories a Lighthouse summary row scores, keyed as the collector
 * writes them (`scripts/metrics-summary-rows.mjs`), in the order shown.
 */
export const LIGHTHOUSE_CATEGORIES = [
  { key: "performance", label: "Performance" },
  { key: "a11y", label: "Accessibility" },
  { key: "best-practices", label: "Best practices" },
  { key: "seo", label: "SEO" },
] as const;

export type LighthouseCategoryKey = (typeof LIGHTHOUSE_CATEGORIES)[number]["key"];

/** Lighthouse's own bands: 90–100 good, 50–89 needs improvement, 0–49 poor. */
export type LighthouseBand = "good" | "needs-improvement" | "poor";

/**
 * The registry's reason when no summary row exists. Other sensors return the
 * same code for their own summaries, so its wording stays out of the shared
 * `SENSOR_GAP_EXPLANATIONS` map.
 */
const LIGHTHOUSE_SUMMARY_MISSING = "summary_missing";
const LIGHTHOUSE_SUMMARY_MISSING_EXPLANATION =
  "Needs a summary row from the weekly Lighthouse workflow; this report found none.";

const LIGHTHOUSE_GOOD_MIN = 90;
const LIGHTHOUSE_NEEDS_IMPROVEMENT_MIN = 50;

/** A score on Lighthouse's 0–100 scale, with the band that number falls in. */
export interface LighthouseScore {
  readonly value: number;
  readonly band: LighthouseBand;
}

/** One measured route. A category the row did not score is null, never 0. */
export type LighthouseRoute = { readonly url: string } & {
  readonly [K in LighthouseCategoryKey]: LighthouseScore | null;
};

/**
 * Change since the previous collection. Routes are matched by URL; a category
 * missing a score on either side has no entry, so it never reads as a change
 * from zero.
 */
export interface LighthouseTrend {
  /** Date (YYYY-MM-DD) of the previous collection, when it said. */
  readonly previousOn: string | null;
  /** Per matched route, the signed change in points for each category scored on both sides. */
  readonly changes: Readonly<Record<string, Partial<Record<LighthouseCategoryKey, number>>>>;
  /**
   * Per matched route, the score now (0–100) of each category that had none in
   * the previous collection (#10359). Routes with none are omitted.
   */
  readonly newlyScored: Readonly<Record<string, Partial<Record<LighthouseCategoryKey, number>>>>;
  /**
   * Per matched route, the score it had (0–100) of each category the previous
   * collection scored and this one did not. Routes with none are omitted.
   */
  readonly noLongerScored: Readonly<Record<string, Partial<Record<LighthouseCategoryKey, number>>>>;
  /** Routes measured now but not in the previous collection. */
  readonly newRoutes: readonly string[];
  /** Routes in the previous collection but not measured now. */
  readonly droppedRoutes: readonly string[];
}

/** Safe view model for the lighthouse panel — empty when unavailable. */
export interface LighthouseMetrics {
  readonly available: boolean;
  /** Why the sensor has no data, when it said. Null when available or unexplained. */
  readonly unavailableReason: string | null;
  /** Date (YYYY-MM-DD) of the collection the routes come from. */
  readonly collectedOn: string | null;
  readonly routes: ReadonlyArray<LighthouseRoute>;
  /** Null unless the sensor carried a previous collection to compare with. */
  readonly trend: LighthouseTrend | null;
  /** Per category, the routes scoring below the good band. Categories with none are omitted. */
  readonly belowGood: ReadonlyArray<{ readonly label: string; readonly urls: readonly string[] }>;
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
    ciHealth: ["pass_rate_pct", "completed"],
    prMetrics: ["latest"],
    issues: ["queue_depth", "open"],
  },
} as const;

/** Safe view model for AiHealthPage — every field is null/empty on a miss. */
export interface HealthMetrics {
  readonly timestamp: string | null;
  readonly ciPassRate: number | null;
  readonly ciRecentRuns: number | null;
  readonly prsMerged: number | null;
  /** Date (YYYY-MM-DD) of the prMetrics snapshot behind `prsMerged`; it updates weekly, not daily. */
  readonly prMetricsAsOf: string | null;
  readonly issuesReady: number | null;
  readonly issuesOpen: number | null;
  readonly sensorsAvailable: number | null;
  readonly sensorsTotal: number | null;
  readonly sensorEntries: ReadonlyArray<readonly [string, Record<string, unknown>]>;
  readonly regressionLabels: readonly string[];
  readonly queueEfficiency: QueueEfficiencyMetrics;
  readonly reviewBurden: ReviewBurdenMetrics;
  readonly productionHealth: ProductionHealthMetrics;
  readonly lighthouse: LighthouseMetrics;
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
    distribution: Object.entries(distribution).map(
      ([tier, stats]) => [tier, readNumber(asRecord(stats).count) ?? 0] as const
    ),
  };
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
    rubberStampRatio: readNumber(reviewBurden.overall_rubber_stamp_ratio),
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

/**
 * A raw 0–1 Lighthouse score as the 0–100 number Lighthouse itself reports.
 * Anything that is not a score in range is null, so the panel says "not
 * measured" instead of printing a zero nobody measured.
 */
export function toLighthouseScore(raw: unknown): LighthouseScore | null {
  if (typeof raw !== "number" || !(raw >= 0 && raw <= 1)) return null;
  const value = Math.round(raw * 100);
  const band =
    value >= LIGHTHOUSE_GOOD_MIN
      ? "good"
      : value >= LIGHTHOUSE_NEEDS_IMPROVEMENT_MIN
        ? "needs-improvement"
        : "poor";
  return { value, band };
}

/** A date string only when it parses; formatting an unparseable one throws at render. */
function readDate(value: unknown): string | null {
  const text = readString(value);
  if (text == null || !/^\d{4}-\d{2}-\d{2}/.test(text)) return null;
  return Number.isNaN(Date.parse(text)) ? null : text;
}

/** Builds the trend against the sensor's previous collection; null when it has none. */
function normalizeLighthouseTrend(
  lighthouse: Record<string, unknown>,
  routes: ReadonlyArray<LighthouseRoute>
): LighthouseTrend | null {
  const previous = asRecord(lighthouse.previous);
  const rawPrevious = Array.isArray(previous.surfaces) ? previous.surfaces : [];
  const previousRoutes = rawPrevious
    .map(asRecord)
    .filter((s) => readString(s.url) != null)
    .map((s) => {
      const scores = asRecord(s.scores);
      return {
        url: readString(s.url) ?? "",
        ...Object.fromEntries(
          LIGHTHOUSE_CATEGORIES.map(({ key }) => [key, toLighthouseScore(scores[key])])
        ),
      } as LighthouseRoute;
    });
  if (previousRoutes.length === 0) return null;

  const before = new Map(previousRoutes.map((route) => [route.url, route]));
  const changes: Record<string, Partial<Record<LighthouseCategoryKey, number>>> = {};
  const newlyScored: Record<string, Partial<Record<LighthouseCategoryKey, number>>> = {};
  const noLongerScored: Record<string, Partial<Record<LighthouseCategoryKey, number>>> = {};
  for (const route of routes) {
    const earlier = before.get(route.url);
    if (earlier == null) continue;
    const routeChanges: Partial<Record<LighthouseCategoryKey, number>> = {};
    const routeNewlyScored: Partial<Record<LighthouseCategoryKey, number>> = {};
    const routeNoLongerScored: Partial<Record<LighthouseCategoryKey, number>> = {};
    for (const { key } of LIGHTHOUSE_CATEGORIES) {
      const now = route[key];
      const then = earlier[key];
      if (now != null && then != null) routeChanges[key] = now.value - then.value;
      else if (now != null) routeNewlyScored[key] = now.value;
      else if (then != null) routeNoLongerScored[key] = then.value;
    }
    changes[route.url] = routeChanges;
    if (Object.keys(routeNewlyScored).length > 0) newlyScored[route.url] = routeNewlyScored;
    if (Object.keys(routeNoLongerScored).length > 0) {
      noLongerScored[route.url] = routeNoLongerScored;
    }
  }
  const nowUrls = new Set(routes.map((route) => route.url));
  return {
    previousOn: readDate(previous.collected_on),
    changes,
    newlyScored,
    noLongerScored,
    newRoutes: routes.filter((route) => !before.has(route.url)).map((route) => route.url),
    droppedRoutes: previousRoutes.filter((route) => !nowUrls.has(route.url)).map((r) => r.url),
  };
}

/** Extracts the safe view model for the lighthouse panel from the raw sensor entry. */
function normalizeLighthouse(sensors: Record<string, unknown>): LighthouseMetrics {
  const lighthouse = asRecord(sensors.lighthouse);
  const rawSurfaces = Array.isArray(lighthouse.surfaces) ? lighthouse.surfaces : [];
  const surfaces = rawSurfaces.map(asRecord).filter((s) => readString(s.url) != null);
  const routes = surfaces.map((surface): LighthouseRoute => {
    const scores = asRecord(surface.scores);
    return {
      url: readString(surface.url) ?? "",
      performance: toLighthouseScore(scores.performance),
      a11y: toLighthouseScore(scores.a11y),
      "best-practices": toLighthouseScore(scores["best-practices"]),
      seo: toLighthouseScore(scores.seo),
    };
  });
  const available = lighthouse.available === true;

  return {
    available,
    unavailableReason: available
      ? null
      : lighthouse.reason === LIGHTHOUSE_SUMMARY_MISSING
        ? LIGHTHOUSE_SUMMARY_MISSING_EXPLANATION
        : (describeSensorGap(lighthouse) ?? readString(lighthouse.note)),
    // Every surface of one row carries that row's date.
    collectedOn: readDate(surfaces[0]?.last_audit),
    routes,
    trend: available ? normalizeLighthouseTrend(lighthouse, routes) : null,
    belowGood: LIGHTHOUSE_CATEGORIES.map(({ key, label }) => ({
      label,
      urls: routes
        .filter((route) => route[key] != null && route[key].band !== "good")
        .map((route) => route.url),
    })).filter(({ urls }) => urls.length > 0),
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
};

/** Why a sensor is unavailable, or null when it is available or gave no reason. */
export function describeSensorGap(sensor: Record<string, unknown>): string | null {
  if (sensor.available === true) return null;
  const code = readString(sensor.reason) ?? readString(sensor.state);
  if (code != null) return SENSOR_GAP_EXPLANATIONS[code] ?? code;
  return readString(sensor.error);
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

  return {
    timestamp: readString(raw.timestamp) ?? readString(raw.generated_at),
    ciPassRate: readNumber(ciHealth.pass_rate_pct),
    ciRecentRuns: readNumber(ciHealth.completed),
    prsMerged: readNumber(prMetricsLatest.merged),
    prMetricsAsOf: readString(prMetricsLatest.date),
    issuesReady: readNumber(issues.queue_depth),
    issuesOpen: readNumber(issues.open),
    sensorsAvailable: readNumber(summary.sensors_available),
    sensorsTotal: readNumber(summary.sensors_total),
    sensorEntries: Object.entries(sensors).map(([key, value]) => [key, asRecord(value)] as const),
    regressionLabels: regressions.map(formatRegressionLabel),
    queueEfficiency: normalizeQueueEfficiency(sensors),
    reviewBurden: normalizeReviewBurden(sensors),
    productionHealth: normalizeProductionHealth(sensors),
    lighthouse: normalizeLighthouse(sensors),
    acmm: normalizeAcmm(sensors),
    prCategoryBreakdown: normalizePrCategoryMetrics(sensors),
  };
}
