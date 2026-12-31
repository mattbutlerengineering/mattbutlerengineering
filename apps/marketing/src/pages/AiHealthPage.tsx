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
  describeSensorNote,
  type SensorReport,
  type QueueEfficiencyMetrics,
  type ReviewBurdenMetrics,
  type ProductionHealthMetrics,
  type SentryErrorsMetrics,
  type SentryErrorProject,
  type AcmmMetrics,
  type PrCategoryBreakdownMetrics,
  type PrCategoryBreakdownStats,
} from "../data/ai-health.js";
import { describeSensor, sensorLabel } from "../data/sensor-labels.js";
import { alignLatestWithSnapshot, normalizeHealthTrends } from "../data/ai-health-trends.js";
import { ServiceTrendChart } from "../components/ServiceTrendChart.js";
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
                ? "No PR cost rows recorded yet"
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
          on green CI with zero non-bot review submissions. There is no review burden to measure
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
 * Change since the previous collection as words plus a signed number, never
 * colour alone. A project the previous collection did not list says so rather
 * than reading as a change from zero.
 */
function describeErrorChange(change: number | null): string {
  if (change == null) return "No earlier count";
  if (change === 0) return "No change";
  const sign = change > 0 ? "+" : "−";
  return `${change > 0 ? "Up" : "Down"} ${Math.abs(change)} (${sign}${Math.abs(change)})`;
}

const SENTRY_COLUMNS = [
  { key: "project", header: "Project" },
  {
    key: "errors",
    header: "Errors",
    render: (row: SentryErrorProject) => <Text as="span">{row.errors}</Text>,
  },
  {
    key: "change",
    header: "Since last collection",
    render: (row: SentryErrorProject) => <Text as="span">{describeErrorChange(row.change)}</Text>,
  },
];

/**
 * Sentry error-event counts per project over the collection window (#11515).
 * Errors only: the Sentry plan carries no performance data.
 */
function SentryErrorsPanel({ sentryErrors }: { sentryErrors: SentryErrorsMetrics }) {
  const captionId = useId();

  if (!sentryErrors.available) {
    return (
      <div data-testid="sentry-errors-panel">
        <div className={styles.sensorGrid}>
          <div className={styles.sensorRow}>
            <Text className={styles.sensorName}>{sensorLabel("sentryErrors")}</Text>
            <div className={styles.sensorBadge}>
              <Badge variant="warning" size="sm">
                Unavailable
              </Badge>
            </div>
          </div>
        </div>
        {sentryErrors.unavailableReason != null && (
          <Text className={styles.panelNote}>{sentryErrors.unavailableReason}</Text>
        )}
      </div>
    );
  }

  if (sentryErrors.projects.length === 0) {
    return (
      <div data-testid="sentry-errors-panel">
        <Text className={styles.panelNote}>No projects reported.</Text>
      </div>
    );
  }

  const total = sentryErrors.projects.reduce((sum, row) => sum + row.errors, 0);
  const windowText =
    sentryErrors.windowDays == null ? "" : ` in the last ${sentryErrors.windowDays} days`;

  return (
    <div data-testid="sentry-errors-panel">
      <div className={styles.sentryTable} role="group" aria-labelledby={captionId}>
        <Text id={captionId} className={styles.tableCaption}>
          Sentry error events by project{windowText}
          {sentryErrors.collectedAt == null
            ? ""
            : `, collected ${formatMeasuredAt(sentryErrors.collectedAt)}`}
          .
        </Text>
        <Table<SentryErrorProject>
          columns={SENTRY_COLUMNS}
          data={[...sentryErrors.projects]}
          rowKey={(row) => row.project}
          density="compact"
        />
      </div>
      <Text className={styles.panelNote}>
        {total === 0
          ? `No error events${windowText}.`
          : `${total} error ${total === 1 ? "event" : "events"} across ${sentryErrors.projects.length} projects${windowText}.`}
      </Text>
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
      {breakdown.partial ? (
        <Text className={styles.panelNote}>
          Not every PR in the {breakdown.windowDays}-day window could be read, so no counts are
          shown.
        </Text>
      ) : (
        breakdown.windowDays != null && (
          <Text className={styles.panelNote}>{breakdown.windowDays}-day window</Text>
        )
      )}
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
  const stale = isReportStale(report.generated_at);
  const trends = normalizeHealthTrends(trendsPayload);
  const trendPhase = trendsError ? "error" : trendsPayload === undefined ? "loading" : "ready";

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <Heading level={1}>AI Health Dashboard</Heading>
        <Text className={styles.subtitle}>
          {stale
            ? "Snapshot metrics for the AI agent system — sensors, CI, PRs, and issue pipeline"
            : "Live metrics for the AI agent system — sensors, CI, PRs, and issue pipeline"}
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
          own date, so it can trail the report time above.
        </Text>
      </header>

      {stale && (
        <Alert variant="warning" title="Data may be out of date" className={styles.staleBanner}>
          This report is more than a day old and may not reflect the current system state.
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
            <Text className={styles.statNote}>
              {formatCount(metrics.ciPassed)} passed, {formatCount(metrics.ciFailed)} failed
            </Text>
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
            series={alignLatestWithSnapshot(
              trends.queueEfficiency,
              metrics.timestamp,
              metrics.queueEfficiency.composite ?? null
            )}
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
          <ServiceTrendChart
            series={trends.mutationScore}
            min={PERCENT_MIN}
            max={PERCENT_MAX}
            formatValue={formatPercent}
            caption="Mutation score by service"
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
        <Heading level={2}>Sentry Errors</Heading>
        <SentryErrorsPanel sentryErrors={metrics.sentryErrors} />
      </section>

      <section className={styles.section}>
        <Heading level={2}>PR Categories</Heading>
        <PrCategoryBreakdownPanel breakdown={metrics.prCategoryBreakdown} />
      </section>

      <section className={styles.section}>
        <Heading level={2}>ACMM Maturity</Heading>
        <AcmmPanel acmm={metrics.acmm} />
        <div className={styles.acmmTrend}>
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
        </div>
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
                {describeSensorNote(key, sensor) != null && (
                  <Text className={styles.statNote}>{describeSensorNote(key, sensor)}</Text>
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
        {metrics.regressions.length > 0 ? (
          <div className={styles.sensorGrid}>
            {metrics.regressions.map(({ label, detail }) => (
              <div key={label} className={`${styles.sensorRow} ${styles.regressionRow}`}>
                <Text>{label}</Text>
                {detail != null && <Text className={styles.statNote}>{detail}</Text>}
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
