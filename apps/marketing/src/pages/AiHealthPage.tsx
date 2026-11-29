import { useId, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, Badge, Heading, Text, Spinner, Alert, Table } from "@mattbutlerengineering/rialto";
import {
  formatSensorStatus,
  endpointVariant,
  getSensorVariant,
  formatPercent,
  formatRatio,
  formatMeasuredAt,
  formatTimestamp,
  formatTimestampWithZone,
  isReportStale,
} from "../utils/formatters.js";
import {
  normalizeSensorReport,
  describeSensorGap,
  type SensorReport,
  type QueueEfficiencyMetrics,
  type ReviewBurdenMetrics,
  type ProductionHealthMetrics,
  LIGHTHOUSE_CATEGORIES,
  type LighthouseMetrics,
  type LighthouseRoute,
  type LighthouseScore,
  type LighthouseTrend,
  type AcmmMetrics,
  type PrCategoryBreakdownMetrics,
  type PrCategoryBreakdownStats,
} from "../data/ai-health.js";
import { describeSensor, sensorLabel } from "../data/sensor-labels.js";
import { normalizeHealthTrends } from "../data/ai-health-trends.js";
import { TrendChart } from "../components/TrendChart.js";
import styles from "./AiHealthPage.module.css";
import { DashboardPurpose } from "../components/DashboardPurpose";

const PLACEHOLDER = "—";

/** ACMM's own level range, so the axis shows absolute progress, not just the data's spread. */
const ACMM_MIN_LEVEL = 0;
const ACMM_MAX_LEVEL = 6;
/** The composite is a 0–1 score. */
const COMPOSITE_MIN = 0;
const COMPOSITE_MAX = 1;

const PERCENT_MIN = 0;
const PERCENT_MAX = 100;

const formatLevel = (value: number) => String(value);
const formatComposite = (value: number) => value.toFixed(2);

function formatCount(value: number | null): string {
  return value == null ? PLACEHOLDER : String(value);
}

function formatUsd(value: number | null): string {
  return value == null ? PLACEHOLDER : `$${value.toFixed(2)}`;
}

function formatHours(value: number | null): string {
  return value == null ? PLACEHOLDER : `${value}h`;
}

function QueueEfficiencyPanel({ queueEfficiency }: { queueEfficiency: QueueEfficiencyMetrics }) {
  if (!queueEfficiency.available) {
    return (
      <div className={styles.sensorGrid}>
        <div className={styles.sensorRow}>
          <Text className={styles.sensorName}>{sensorLabel("queueEfficiency")}</Text>
          <div className={styles.sensorBadge}>
            <Badge variant="warning" size="sm">
              Unavailable
            </Badge>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={styles.statGrid}>
        <Card className={styles.statCard}>
          <Text className={styles.statLabel}>Composite Score</Text>
          <Text className={styles.statValue}>
            {queueEfficiency.composite == null ? PLACEHOLDER : queueEfficiency.composite.toFixed(2)}
          </Text>
        </Card>
        <Card className={styles.statCard}>
          <Text className={styles.statLabel}>First-Pass Success</Text>
          <Text className={styles.statValue}>
            {queueEfficiency.firstPassSuccessRate == null
              ? PLACEHOLDER
              : formatRatio(queueEfficiency.firstPassSuccessRate)}
          </Text>
        </Card>
        <Card className={styles.statCard}>
          <Text className={styles.statLabel}>Cost / Issue</Text>
          {/* #9016: a bare "—" in the value slot still read as a data-quality
              flag to the live site audit even with an explanatory note below
              it (#8632). The value slot itself must never be a bare dash —
              it carries the explanation directly when there is no number. */}
          <Text
            className={
              queueEfficiency.costPerIssue == null
                ? `${styles.statValue} ${styles.statValueText}`
                : styles.statValue
            }
          >
            {queueEfficiency.costPerIssue == null
              ? queueEfficiency.costCoverage === 0
                ? "Not instrumented yet (#5627)"
                : "No PR cost data matched this window"
              : formatUsd(queueEfficiency.costPerIssue)}
          </Text>
        </Card>
        <Card className={styles.statCard}>
          <Text className={styles.statLabel}>Time to Merge</Text>
          <Text className={styles.statValue}>
            {formatHours(queueEfficiency.medianTimeToMergeHours)}
          </Text>
        </Card>
      </div>
      {queueEfficiency.distribution.length > 0 && (
        <div className={styles.sensorGrid}>
          {queueEfficiency.distribution.map(([tier, count]) => (
            <div key={tier} className={styles.sensorRow}>
              <Text className={styles.sensorName}>{tier}</Text>
              <Text>{count}</Text>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function ReviewBurdenPanel({ reviewBurden }: { reviewBurden: ReviewBurdenMetrics }) {
  if (!reviewBurden.available) {
    return (
      <div className={styles.sensorGrid} data-testid="review-burden-panel">
        <div className={styles.sensorRow}>
          <Text className={styles.sensorName}>{sensorLabel("reviewBurden")}</Text>
          <div className={styles.sensorBadge}>
            <Badge variant="warning" size="sm">
              Unavailable
            </Badge>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="review-burden-panel">
      <div className={styles.statGrid}>
        <Card className={styles.statCard}>
          <Text className={styles.statLabel}>Reviewers</Text>
          <Text className={styles.statValue}>{formatCount(reviewBurden.totalReviewers)}</Text>
        </Card>
        <Card className={styles.statCard}>
          <Text className={styles.statLabel}>Reviews</Text>
          <Text className={styles.statValue}>{formatCount(reviewBurden.totalReviews)}</Text>
        </Card>
        <Card className={styles.statCard}>
          <Text className={styles.statLabel}>Rubber-Stamped</Text>
          <Text className={styles.statValue}>
            {/* A structural zero has no ratio to report. Rendering 0.0% here
                would read as a passing score for a repo that has no formal
                review stage to score (#5619). The flag comes from the
                collector's own classification — never inferred from a zero. */}
            {reviewBurden.noFormalReviewStage || reviewBurden.rubberStampRatio == null
              ? PLACEHOLDER
              : formatRatio(reviewBurden.rubberStampRatio)}
          </Text>
        </Card>
        <Card className={styles.statCard}>
          <Text className={styles.statLabel}>Closed PRs</Text>
          <Text className={styles.statValue}>{formatCount(reviewBurden.totalClosedPrs)}</Text>
          <Text className={styles.statNote}>
            {reviewBurden.windowDays == null
              ? PLACEHOLDER
              : `${reviewBurden.windowDays}-day window`}
          </Text>
        </Card>
      </div>
      {reviewBurden.noFormalReviewStage && (
        <Text className={styles.panelNote} data-testid="review-burden-no-formal-stage">
          No formal review stage: all {formatCount(reviewBurden.totalClosedPrs)} sampled PRs merged
          on green CI with zero GitHub review submissions. There is no review burden to measure
          here, so the rubber-stamp ratio is not reported rather than shown as 0%.
        </Text>
      )}
    </div>
  );
}

function ProductionHealthPanel({
  productionHealth,
}: {
  productionHealth: ProductionHealthMetrics;
}) {
  if (!productionHealth.available) {
    return (
      <div className={styles.sensorGrid} data-testid="production-health-panel">
        <div className={styles.sensorRow}>
          <Text className={styles.sensorName}>{sensorLabel("productionHealth")}</Text>
          <div className={styles.sensorBadge}>
            <Badge variant="warning" size="sm">
              Unavailable
            </Badge>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="production-health-panel">
      <div className={styles.sensorGrid}>
        {productionHealth.endpoints.map((endpoint) => (
          <div key={endpoint.name} className={styles.sensorRow}>
            <Text className={styles.sensorName}>{endpoint.name}</Text>
            <div className={styles.sensorBadge}>
              <Badge variant={endpointVariant(endpoint.status)} size="sm">
                {endpoint.status}
              </Badge>
            </div>
          </div>
        ))}
      </div>
      <Text className={styles.panelNote}>
        Last checked{" "}
        {productionHealth.collectedAt == null
          ? PLACEHOLDER
          : formatTimestamp(productionHealth.collectedAt)}
      </Text>
    </div>
  );
}

/**
 * One Lighthouse score on its 0–100 scale. A score below the good band keeps
 * its number and gains the band in words, so it is never read as fine and
 * colour is never the only carrier. An unscored category is said, not zeroed.
 */
function LighthouseScoreCell({ score }: { score: LighthouseScore | null }) {
  if (score == null) return <Text as="span">Not measured</Text>;
  if (score.band === "good") return <Text as="span">{score.value}</Text>;
  return (
    <Text className={styles.lowScore}>
      <Text as="span">{score.value}</Text>
      <Badge variant={score.band === "poor" ? "error" : "warning"} size="sm">
        {score.band === "poor" ? "Poor" : "Needs improvement"}
      </Badge>
    </Text>
  );
}

const LIGHTHOUSE_COLUMNS = [
  { key: "url", header: "Route" },
  ...LIGHTHOUSE_CATEGORIES.map(({ key, label }) => ({
    key,
    header: label,
    render: (route: LighthouseRoute) => <LighthouseScoreCell score={route[key]} />,
  })),
];

/**
 * Each matched route's moved categories as words plus a signed number, never
 * colour alone. "No score changed" is only said of scores that were compared:
 * with none scored on both sides the note says so, and a category scored on
 * one side only is named rather than read as unchanged (#10359).
 */
function LighthouseTrendNotes({ trend }: { trend: LighthouseTrend }) {
  const since =
    trend.previousOn == null ? "the previous collection" : formatMeasuredAt(trend.previousOn);
  const comparedCount = Object.values(trend.changes).reduce(
    (count, byCategory) => count + Object.keys(byCategory).length,
    0
  );
  const newlyScored = Object.entries(trend.newlyScored).flatMap(([url, byCategory]) =>
    LIGHTHOUSE_CATEGORIES.flatMap(({ key, label }) =>
      byCategory[key] == null ? [] : [`${url} ${label} ${byCategory[key]}`]
    )
  );
  const noLongerScored = Object.entries(trend.noLongerScored).flatMap(([url, byCategory]) =>
    LIGHTHOUSE_CATEGORIES.flatMap(({ key, label }) =>
      byCategory[key] == null ? [] : [`${url} ${label} (was ${byCategory[key]})`]
    )
  );
  const oneSided = newlyScored.length + noLongerScored.length > 0;
  const lines = Object.entries(trend.changes).flatMap(([url, byCategory]) =>
    LIGHTHOUSE_CATEGORIES.flatMap(({ key, label }) => {
      const delta = byCategory[key];
      if (delta == null || delta === 0) return [];
      const sign = delta > 0 ? "+" : "−";
      return [
        `${url} ${label}: ${delta > 0 ? "up" : "down"} ${Math.abs(delta)} (${sign}${Math.abs(delta)})`,
      ];
    })
  );
  return (
    <div data-testid="lighthouse-trend">
      {lines.length === 0 ? (
        <Text className={styles.panelNote}>
          {comparedCount === 0
            ? `No score could be compared with ${
                trend.previousOn == null ? since : `the collection from ${since}`
              }.`
            : `No ${oneSided ? "compared score" : "score"} changed since ${since}.`}
        </Text>
      ) : (
        <>
          <Text className={styles.panelNote}>Change since {since}, in points out of 100:</Text>
          <ul>
            {lines.map((line) => (
              <li key={line}>
                <Text as="span">{line}</Text>
              </li>
            ))}
          </ul>
        </>
      )}
      {newlyScored.length > 0 && (
        <Text className={styles.panelNote}>Newly scored: {newlyScored.join(", ")}.</Text>
      )}
      {noLongerScored.length > 0 && (
        <Text className={styles.panelNote}>No longer scored: {noLongerScored.join(", ")}.</Text>
      )}
      {trend.newRoutes.length > 0 && (
        <Text className={styles.panelNote}>
          No earlier score for: {trend.newRoutes.join(", ")}.
        </Text>
      )}
      {trend.droppedRoutes.length > 0 && (
        <Text className={styles.panelNote}>
          No longer measured: {trend.droppedRoutes.join(", ")}.
        </Text>
      )}
    </div>
  );
}

/**
 * The latest Lighthouse collection, one row per measured route (#9656). When
 * the sensor entry also carries the collection before it, the change since
 * then is stated under the table (#10350); with one collection, no trend is.
 */
function LighthousePanel({ lighthouse }: { lighthouse: LighthouseMetrics }) {
  const captionId = useId();

  if (!lighthouse.available) {
    return (
      <div data-testid="lighthouse-panel">
        <div className={styles.sensorGrid}>
          <div className={styles.sensorRow}>
            <Text className={styles.sensorName}>{sensorLabel("lighthouse")}</Text>
            <div className={styles.sensorBadge}>
              <Badge variant="warning" size="sm">
                Unavailable
              </Badge>
            </div>
          </div>
        </div>
        {lighthouse.unavailableReason != null && (
          <Text className={styles.panelNote}>{lighthouse.unavailableReason}</Text>
        )}
      </div>
    );
  }

  if (lighthouse.routes.length === 0) {
    return (
      <div data-testid="lighthouse-panel">
        <Text className={styles.panelNote}>No routes reported.</Text>
      </div>
    );
  }

  const routeCount = lighthouse.routes.length;

  return (
    <div data-testid="lighthouse-panel">
      <div role="group" aria-labelledby={captionId}>
        <Text id={captionId} className={styles.tableCaption}>
          Lighthouse scores by route
          {lighthouse.collectedOn == null
            ? ""
            : `, collected ${formatMeasuredAt(lighthouse.collectedOn)}`}
          . Each score is out of 100; 90 or above is good.
        </Text>
        <Table<LighthouseRoute>
          columns={LIGHTHOUSE_COLUMNS}
          data={[...lighthouse.routes]}
          rowKey={(route) => route.url}
          density="compact"
        />
      </div>
      {lighthouse.trend != null && <LighthouseTrendNotes trend={lighthouse.trend} />}
      {lighthouse.belowGood.length === 0 ? (
        <Text className={styles.panelNote}>Every score is 90 or above.</Text>
      ) : (
        // The routes are named here as well as in the table: on a narrow screen
        // the table scrolls sideways, and a low score must not sit off-screen.
        lighthouse.belowGood.map(({ label, urls }) => (
          <Text key={label} className={styles.panelNote}>
            {`${label} is below 90 on ${urls.length} of ${routeCount} ${
              routeCount === 1 ? "route" : "routes"
            }: ${urls.join(", ")}.`}
          </Text>
        ))
      )}
    </div>
  );
}

function AcmmPanel({ acmm }: { acmm: AcmmMetrics }) {
  if (!acmm.available) {
    return (
      <div className={styles.sensorGrid}>
        <div className={styles.sensorRow}>
          <Text className={styles.sensorName}>{sensorLabel("acmm")}</Text>
          <div className={styles.sensorBadge}>
            <Badge variant="warning" size="sm">
              Unavailable
            </Badge>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={styles.statGrid}>
        <Card className={styles.statCard}>
          <Text className={styles.statLabel}>Maturity Level</Text>
          <Text className={styles.statValue}>
            {acmm.level == null ? PLACEHOLDER : `Level ${acmm.level}`}
          </Text>
          {acmm.levelName && <Text className={styles.statNote}>{acmm.levelName}</Text>}
        </Card>
        <Card className={styles.statCard}>
          <Text className={styles.statLabel}>Criteria Detected</Text>
          <Text className={styles.statValue}>
            {acmm.criteriaMet == null || acmm.criteriaTotal == null
              ? PLACEHOLDER
              : `${acmm.criteriaMet}/${acmm.criteriaTotal}`}
          </Text>
        </Card>
      </div>
      {acmm.capped && acmm.failingGates.length > 0 && (
        <Alert
          variant="warning"
          title="Maturity level capped by a blocking gate"
          className={styles.staleBanner}
        >
          <ul>
            {acmm.failingGates.map((gate) => (
              <li key={gate.description}>{gate.description}</li>
            ))}
          </ul>
        </Alert>
      )}
    </>
  );
}

function PrCategoryRate({
  category,
  stats,
}: {
  category: string;
  stats: PrCategoryBreakdownStats;
}) {
  // A low-sample rate (e.g. 0% from one closed PR) overstates confidence, so
  // it is replaced by an explicit label rather than shown as a bare percentage.
  if (stats.lowSample) {
    return (
      <Text data-testid={`pr-category-low-sample-${category}`}>
        {stats.totalDecided == null
          ? "sample size unknown, too few to trust"
          : `n=${stats.totalDecided}, too few to trust`}
      </Text>
    );
  }
  return (
    <Text>{stats.acceptanceRate == null ? PLACEHOLDER : formatRatio(stats.acceptanceRate)}</Text>
  );
}

function PrCategoryBreakdownPanel({ breakdown }: { breakdown: PrCategoryBreakdownMetrics }) {
  const body = !breakdown.available ? (
    <div className={styles.sensorGrid}>
      <div className={styles.sensorRow}>
        <Text className={styles.sensorName}>{sensorLabel("prCategoryMetrics")}</Text>
        <div className={styles.sensorBadge}>
          <Badge variant="warning" size="sm">
            Unavailable
          </Badge>
        </div>
      </div>
    </div>
  ) : breakdown.byCategory.length === 0 ? (
    <div className={styles.sensorGrid}>
      <Text className={styles.panelNote}>No categorized PRs reported.</Text>
    </div>
  ) : (
    <div className={styles.sensorGrid} role="list" aria-label="PR categories">
      {breakdown.byCategory.map(([category, stats]) => (
        <div key={category} className={styles.sensorRow} role="listitem">
          <Text className={styles.sensorName}>{category}</Text>
          <PrCategoryRate category={category} stats={stats} />
          <Text className={styles.statNote}>
            {formatCount(stats.merged)}/{formatCount(stats.totalDecided)} merged
          </Text>
        </div>
      ))}
    </div>
  );

  return (
    <div role="region" aria-label="PR categories">
      {body}
    </div>
  );
}

async function fetchSensorReport(signal: AbortSignal): Promise<SensorReport> {
  const response = await fetch("/sensor-report.json", { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as SensorReport;
}

/**
 * The trend series (#5443). Same mechanism as the snapshot report above — a
 * static JSON under `public/`, regenerated by the same `scripts/sensor-report.mjs`
 * run — so the two can never disagree about how current the page is. Returned
 * as `unknown`: `normalizeHealthTrends` is what decides its shape.
 */
async function fetchHealthTrends(signal: AbortSignal): Promise<unknown> {
  const response = await fetch("/ai-health-trends.json", { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as unknown;
}

/**
 * Both trend charts share one payload, so they share its loading and error
 * states. An absent payload is reported as absent rather than rendered as an
 * empty chart, which would read as "no history exists".
 */
function TrendSlot({
  phase,
  children,
}: {
  phase: "loading" | "error" | "ready";
  children: ReactNode;
}) {
  if (phase === "loading") {
    return <Text className={styles.statNote}>Loading trend history…</Text>;
  }
  if (phase === "error") {
    return <Text className={styles.statNote}>Trend history unavailable.</Text>;
  }
  return <>{children}</>;
}

export function AiHealthPage() {
  const {
    data: report,
    isLoading,
    error,
  } = useQuery<SensorReport>({
    queryKey: ["sensorReport"],
    queryFn: ({ signal }) => fetchSensorReport(signal),
  });

  const { data: trendsPayload, error: trendsError } = useQuery<unknown>({
    queryKey: ["aiHealthTrends"],
    queryFn: ({ signal }) => fetchHealthTrends(signal),
  });

  if (error) {
    return (
      <div className={styles.container}>
        <Heading level={1}>AI Health Dashboard</Heading>
        <Text className={styles.error}>Error loading sensor report: {error.message}</Text>
      </div>
    );
  }

  if (isLoading || !report) {
    return (
      <div className={styles.container}>
        <Heading level={1}>AI Health Dashboard</Heading>
        <div className={styles.loading}>
          <Spinner size="md" />
        </div>
      </div>
    );
  }

  const metrics = normalizeSensorReport(report);
  const trends = normalizeHealthTrends(trendsPayload);
  const trendPhase = trendsError ? "error" : trendsPayload === undefined ? "loading" : "ready";

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <Heading level={1}>AI Health Dashboard</Heading>
        <Text className={styles.subtitle}>
          Live metrics for the AI agent system — sensors, CI, PRs, and issue pipeline
        </Text>
        <DashboardPurpose current="/ai-health" />
        <Text className={styles.meta}>
          As of {formatTimestampWithZone(metrics.timestamp)}
          {" · "}
          <a href="/sensor-report.json" className={styles.jsonLink}>
            View raw JSON
          </a>
        </Text>
        <Text className={styles.statNote} data-testid="ai-health-freshness-note">
          The sensor panels refresh with each report. PRs Merged (30d) is a weekly count with its
          own date, so it can trail the report time above. There is no separate Review Coverage or
          SDLC Speed panel. This page does not show a review coverage figure; the Eval Pass Rate is
          on the <a href="/metrics">metrics page</a>.
        </Text>
      </header>

      {isReportStale(report.generated_at) && (
        <Alert variant="warning" title="Data may be out of date" className={styles.staleBanner}>
          This report was generated more than 48 hours ago and may not reflect the current system
          state.
        </Alert>
      )}

      <section className={styles.section}>
        <Heading level={2}>Key Metrics</Heading>
        <div className={styles.statGrid}>
          <Card className={styles.statCard}>
            <Text className={styles.statLabel}>CI Pass Rate</Text>
            <Text className={styles.statValue}>
              {metrics.ciPassRate == null ? PLACEHOLDER : formatPercent(metrics.ciPassRate)}
            </Text>
            <Text className={styles.statNote}>{formatCount(metrics.ciRecentRuns)} recent runs</Text>
          </Card>
          <Card className={styles.statCard}>
            <Text className={styles.statLabel}>PRs Merged (30d)</Text>
            <Text className={styles.statValue}>{formatCount(metrics.prsMerged)}</Text>
            {metrics.prMetricsAsOf && (
              <Text className={styles.statNote}>
                snapshot as of {metrics.prMetricsAsOf} (updates weekly)
              </Text>
            )}
          </Card>
          <Card className={styles.statCard}>
            <Text className={styles.statLabel}>Issues Ready</Text>
            <Text className={styles.statValue}>{formatCount(metrics.issuesReady)}</Text>
            <Text className={styles.statNote}>{formatCount(metrics.issuesOpen)} open total</Text>
          </Card>
          <Card className={styles.statCard}>
            <Text className={styles.statLabel}>Sensors Active</Text>
            <Text className={styles.statValue}>
              {formatCount(metrics.sensorsAvailable)}/{formatCount(metrics.sensorsTotal)}
            </Text>
          </Card>
        </div>
      </section>

      <section className={styles.section}>
        <Heading level={2}>Queue Efficiency</Heading>
        <QueueEfficiencyPanel queueEfficiency={metrics.queueEfficiency} />
        <TrendSlot phase={trendPhase}>
          <TrendChart
            series={trends.queueEfficiency}
            min={COMPOSITE_MIN}
            max={COMPOSITE_MAX}
            formatValue={formatComposite}
            valueHeader="Composite"
            testId="queue-efficiency-trend"
          />
        </TrendSlot>
      </section>

      <section className={styles.section}>
        <Heading level={2}>Mutation Score</Heading>
        <TrendSlot phase={trendPhase}>
          <TrendChart
            series={trends.mutationScore}
            min={PERCENT_MIN}
            max={PERCENT_MAX}
            formatValue={formatPercent}
            valueHeader="Score"
            testId="mutation-score-trend"
          />
        </TrendSlot>
      </section>

      <section className={styles.section}>
        <Heading level={2}>Review Burden</Heading>
        <ReviewBurdenPanel reviewBurden={metrics.reviewBurden} />
      </section>

      <section className={styles.section}>
        <Heading level={2}>Production Health</Heading>
        <ProductionHealthPanel productionHealth={metrics.productionHealth} />
      </section>

      <section className={styles.section}>
        <Heading level={2}>Lighthouse</Heading>
        <LighthousePanel lighthouse={metrics.lighthouse} />
      </section>

      <section className={styles.section}>
        <Heading level={2}>PR Categories</Heading>
        <PrCategoryBreakdownPanel breakdown={metrics.prCategoryBreakdown} />
      </section>

      <section className={styles.section}>
        <Heading level={2}>ACMM Maturity</Heading>
        <AcmmPanel acmm={metrics.acmm} />
        <TrendSlot phase={trendPhase}>
          <TrendChart
            series={trends.acmmLevel}
            min={ACMM_MIN_LEVEL}
            max={ACMM_MAX_LEVEL}
            formatValue={formatLevel}
            valueHeader="Level"
            testId="acmm-level-trend"
          />
        </TrendSlot>
      </section>

      <section className={styles.section}>
        <Heading level={2}>Sensor Status</Heading>
        <div className={styles.sensorGrid} data-testid="sensor-status-list">
          {metrics.sensorEntries.map(([key, sensor]) => (
            <div key={key} className={styles.sensorRow}>
              <div>
                <Text className={styles.sensorName}>{sensorLabel(key)}</Text>
                {describeSensor(key) != null && (
                  <Text className={styles.statNote}>{describeSensor(key)}</Text>
                )}
                {describeSensorGap(sensor) != null && (
                  <Text className={styles.statNote}>{describeSensorGap(sensor)}</Text>
                )}
              </div>
              <div className={styles.sensorBadge}>
                <Badge variant={getSensorVariant(sensor.available === true)} size="sm">
                  {formatSensorStatus(sensor.available === true)}
                </Badge>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <Heading level={2}>Active Regressions</Heading>
        {metrics.regressionLabels.length > 0 ? (
          <div className={styles.sensorGrid}>
            {metrics.regressionLabels.map((label) => (
              <div key={label} className={styles.sensorRow}>
                <Text>{label}</Text>
              </div>
            ))}
          </div>
        ) : (
          <Text className={styles.statNote}>No active regressions since last run</Text>
        )}
      </section>
    </div>
  );
}
