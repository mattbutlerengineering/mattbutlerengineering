import { describe, it, expect } from "vitest";
import {
  formatSensorStatus,
  getSensorVariant,
  formatPercent,
  formatTimestamp,
  describeSensorGap,
  describeSensorNote,
  normalizeSensorReport,
  type SensorReport,
} from "./ai-health.js";

// Matches scripts/build-sensor-report.mjs's buildReport() output exactly —
// the real shape written to apps/marketing/public/sensor-report.json.
const MOCK_REPORT: SensorReport = {
  generated_at: "2026-05-09T05:48:08.683Z",
  period: { start: "2026-05-02", end: "2026-05-09" },
  sensors: {
    acmm: { available: true, level: 5, criteria_met: 99, criteria_total: 114 },
    ciHealth: { available: true, pass_rate_pct: 100, passed: 5, completed: 5 },
    prMetrics: { available: true, latest: { merged: 16 }, entry_count: 1 },
    issues: { available: true, created_7d: 20, closed_7d: 16, queue_depth: 2 },
  },
  thresholds: {},
  regressions: [],
  summary: { sensors_available: 6, sensors_total: 7, regressions_detected: 0, status: "healthy" },
};

describe("formatSensorStatus", () => {
  it("returns 'Available' for available sensor", () => {
    expect(formatSensorStatus(true)).toBe("Available");
  });

  it("returns 'Unavailable' for unavailable sensor", () => {
    expect(formatSensorStatus(false)).toBe("Unavailable");
  });
});

describe("getSensorVariant", () => {
  it("returns success for available sensor", () => {
    expect(getSensorVariant(true)).toBe("success");
  });

  it("returns warning for unavailable sensor", () => {
    expect(getSensorVariant(false)).toBe("warning");
  });
});

describe("formatPercent", () => {
  it("formats integer rate as percentage string", () => {
    expect(formatPercent(100)).toBe("100%");
  });

  it("formats zero as 0%", () => {
    expect(formatPercent(0)).toBe("0%");
  });

  it("rounds to one decimal when not whole", () => {
    expect(formatPercent(95.5)).toBe("95.5%");
  });
});

describe("formatTimestamp", () => {
  it("formats ISO timestamp to readable date", () => {
    const result = formatTimestamp("2026-05-09T05:48:08.683Z");
    expect(result).toContain("2026");
    expect(result).toContain("May");
  });

  it("handles null or undefined gracefully", () => {
    expect(formatTimestamp(null)).toBe("Never");
    expect(formatTimestamp(undefined)).toBe("Never");
  });
});

describe("SensorReport type", () => {
  it("mock report matches expected shape", () => {
    // `sensors` is a dynamic Record<string, unknown> — cast known test keys to read them.
    const ciHealth = MOCK_REPORT.sensors.ciHealth as { pass_rate_pct: number };
    const issues = MOCK_REPORT.sensors.issues as { queue_depth: number };
    expect(ciHealth.pass_rate_pct).toBe(100);
    expect(issues.queue_depth).toBe(2);
    expect(MOCK_REPORT.summary.sensors_available).toBe(6);
    expect(MOCK_REPORT.regressions).toEqual([]);
  });
});

describe("normalizeSensorReport — queueEfficiency", () => {
  const QUEUE_EFFICIENCY_REPORT = {
    generated_at: "2026-08-02T20:06:07.196Z",
    sensors: {
      queueEfficiency: {
        available: true,
        composite: 0.95,
        sub_metrics: {
          issues_merged: 32,
          first_pass_success_rate: 0.875,
          median_time_to_merge_hours: 0.6,
          median_rework_cycles: 0,
          cost_per_issue_usd: 1.2,
          review_coverage: 0.25,
        },
        distribution: {
          "size:xs": { count: 12, avg_commits: 1.3, avg_ttm_hours: 2.4 },
          "size:m": { count: 9, avg_commits: 1.6, avg_ttm_hours: 2.3 },
        },
        baseline: null,
        regressions: [],
      },
    },
    regressions: [],
    summary: { sensors_available: 1, sensors_total: 1, regressions_detected: 0 },
  };

  it("extracts composite score and sub-metrics when available", () => {
    const metrics = normalizeSensorReport(QUEUE_EFFICIENCY_REPORT);
    expect(metrics.queueEfficiency.available).toBe(true);
    expect(metrics.queueEfficiency.composite).toBe(0.95);
    expect(metrics.queueEfficiency.firstPassSuccessRate).toBe(0.875);
    expect(metrics.queueEfficiency.costPerIssue).toBe(1.2);
    expect(metrics.queueEfficiency.medianTimeToMergeHours).toBe(0.6);
  });

  it("extracts size-tier distribution counts", () => {
    const metrics = normalizeSensorReport(QUEUE_EFFICIENCY_REPORT);
    expect(metrics.queueEfficiency.distribution).toEqual([
      ["size:xs", 12],
      ["size:m", 9],
    ]);
  });

  it("orders size tiers xs, s, m, l, xl with unknown tiers last in input order", () => {
    const tier = (count: number) => ({ count });
    const metrics = normalizeSensorReport({
      sensors: {
        queueEfficiency: {
          available: true,
          distribution: {
            "size:xl": tier(1),
            "size:weird": tier(7),
            "size:m": tier(2),
            "size:xs": tier(3),
            "size:l": tier(4),
            "size:s": tier(5),
            other: tier(8),
          },
        },
      },
    });
    expect(metrics.queueEfficiency.distribution.map(([name]) => name)).toEqual([
      "size:xs",
      "size:s",
      "size:m",
      "size:l",
      "size:xl",
      "size:weird",
      "other",
    ]);
  });

  it("degrades to unavailable without throwing when the sensor is missing", () => {
    const metrics = normalizeSensorReport({ sensors: {} });
    expect(metrics.queueEfficiency.available).toBe(false);
    expect(metrics.queueEfficiency.composite).toBeNull();
    expect(metrics.queueEfficiency.distribution).toEqual([]);
  });
});

describe("normalizeSensorReport — acmm", () => {
  // Matches scripts/sensors-registry.mjs's acmm registry entry collect() output.
  const ACMM_REPORT = {
    generated_at: "2026-08-31T12:00:00.000Z",
    sensors: {
      acmm: {
        available: true,
        level: 4,
        level_name: "Managed",
        criteria_met: 88,
        criteria_total: 114,
        last_run: "2026-08-30T09:00:00.000Z",
        capped: true,
        failing_gates: [
          {
            name: "queueEfficiency",
            description: "Queue efficiency composite below threshold",
            value: 0.62,
            threshold: 0.75,
            direction: "min",
          },
        ],
      },
    },
    regressions: [],
    summary: { sensors_available: 1, sensors_total: 1, regressions_detected: 0 },
  };

  it("extracts level, criteria, and failing gates when available", () => {
    const metrics = normalizeSensorReport(ACMM_REPORT);
    expect(metrics.acmm.available).toBe(true);
    expect(metrics.acmm.level).toBe(4);
    expect(metrics.acmm.levelName).toBe("Managed");
    expect(metrics.acmm.criteriaMet).toBe(88);
    expect(metrics.acmm.criteriaTotal).toBe(114);
    expect(metrics.acmm.lastRun).toBe("2026-08-30T09:00:00.000Z");
    expect(metrics.acmm.capped).toBe(true);
    expect(metrics.acmm.failingGates).toEqual([
      {
        name: "queueEfficiency",
        description: "Queue efficiency composite below threshold",
        value: 0.62,
        threshold: 0.75,
        direction: "min",
      },
    ]);
  });

  it("degrades to unavailable without throwing when the sensor key is absent", () => {
    const metrics = normalizeSensorReport({ sensors: {} });
    expect(metrics.acmm.available).toBe(false);
    expect(metrics.acmm.level).toBeNull();
    expect(metrics.acmm.levelName).toBeNull();
    expect(metrics.acmm.criteriaMet).toBeNull();
    expect(metrics.acmm.criteriaTotal).toBeNull();
    expect(metrics.acmm.lastRun).toBeNull();
    expect(metrics.acmm.capped).toBe(false);
    expect(metrics.acmm.failingGates).toEqual([]);
  });
});
describe("normalizeSensorReport — reviewBurden", () => {
  // Matches scripts/sensors-registry.mjs's reviewBurden registry entry, which
  // reads the latest entry appended by scripts/acmm/review-burden-metrics.js.
  const REVIEW_BURDEN_REPORT = {
    generated_at: "2026-09-20T12:00:00.000Z",
    sensors: {
      reviewBurden: {
        available: true,
        collected_at: "2026-09-19T04:52:03.798Z",
        window_days: 7,
        total_closed_prs: 73,
        total_reviewers: 3,
        total_reviews: 11,
        overall_rubber_stamp_ratio: 0.09,
        overall_approvals: 11,
        overall_rubber_stamps: 1,
      },
    },
    summary: {
      sensors_available: 1,
      sensors_total: 1,
      regressions_detected: 0,
    },
    regressions: [],
  };

  it("extracts the summary counts the panel renders", () => {
    const metrics = normalizeSensorReport(REVIEW_BURDEN_REPORT);

    expect(metrics.reviewBurden.available).toBe(true);
    expect(metrics.reviewBurden.collectedAt).toBe("2026-09-19T04:52:03.798Z");
    expect(metrics.reviewBurden.windowDays).toBe(7);
    expect(metrics.reviewBurden.totalClosedPrs).toBe(73);
    expect(metrics.reviewBurden.totalReviewers).toBe(3);
    expect(metrics.reviewBurden.totalReviews).toBe(11);
    expect(metrics.reviewBurden.rubberStampRatio).toBe(0.09);
  });

  it.each([0, undefined])("reports no ratio when approvals are %s (#14085)", (approvals) => {
    const metrics = normalizeSensorReport({
      sensors: {
        reviewBurden: {
          available: true,
          total_reviews: 4,
          overall_rubber_stamp_ratio: 0,
          overall_approvals: approvals,
          review_coverage: "measured",
        },
      },
    });

    expect(metrics.reviewBurden.rubberStampRatio).toBeNull();
  });

  it("degrades to unavailable without throwing when the sensor key is absent", () => {
    const metrics = normalizeSensorReport({ sensors: {} });
    expect(metrics.reviewBurden.available).toBe(false);
    expect(metrics.reviewBurden.totalReviewers).toBeNull();
    expect(metrics.reviewBurden.totalReviews).toBeNull();
    expect(metrics.reviewBurden.rubberStampRatio).toBeNull();
    expect(metrics.reviewBurden.collectedAt).toBeNull();
  });

  it("degrades to unavailable when the collector ran but the metrics file was empty", () => {
    // Exactly what the registry entry returns for an empty review-burden.json:
    // an honest `{ available: false }`, never zeroes that look like real data.
    const metrics = normalizeSensorReport({
      sensors: { reviewBurden: { available: false } },
    });
    expect(metrics.reviewBurden.available).toBe(false);
    expect(metrics.reviewBurden.totalReviews).toBeNull();
  });

  // #5619: a zero with a recorded cause and a zero with no recorded cause are
  // different facts, and the panel renders them differently.
  it("carries the structural-zero classification through to the view model", () => {
    const metrics = normalizeSensorReport({
      sensors: {
        reviewBurden: {
          available: true,
          window_days: 7,
          total_closed_prs: 100,
          total_reviewers: 0,
          total_reviews: 0,
          overall_rubber_stamp_ratio: 0,
          review_coverage: "no-formal-review-stage",
          no_formal_review_stage: true,
        },
      },
    });

    expect(metrics.reviewBurden.noFormalReviewStage).toBe(true);
    expect(metrics.reviewBurden.reviewCoverage).toBe("no-formal-review-stage");
  });

  it("does not infer a structural zero from zero counts alone", () => {
    const metrics = normalizeSensorReport({
      sensors: {
        reviewBurden: {
          available: true,
          total_closed_prs: 0,
          total_reviewers: 0,
          total_reviews: 0,
          overall_rubber_stamp_ratio: 0,
          review_coverage: "unknown",
          no_formal_review_stage: false,
        },
      },
    });

    expect(metrics.reviewBurden.noFormalReviewStage).toBe(false);
    expect(metrics.reviewBurden.reviewCoverage).toBe("unknown");
  });

  it("does not invent numbers from a malformed sensor entry", () => {
    const metrics = normalizeSensorReport({
      sensors: { reviewBurden: { available: true, total_reviews: "eleven" } },
    });
    expect(metrics.reviewBurden.available).toBe(true);
    expect(metrics.reviewBurden.totalReviews).toBeNull();
  });
});

describe("normalizeSensorReport — prCategoryBreakdown", () => {
  // Matches scripts/sensors-registry.mjs's prCategoryMetrics registry entry,
  // which reads scripts/collect-pr-metrics.mjs's computePrCategoryMetrics().
  const PR_CATEGORY_REPORT = {
    generated_at: "2026-09-30T12:00:00.000Z",
    sensors: {
      prCategoryMetrics: {
        available: true,
        total_prs: 95,
        total_merged: 95,
        total_closed_without_merge: 0,
        by_category: {
          "tier:trivial": { merged: 55, closed_without_merge: 0, acceptance_rate: 1 },
          "tier:sensitive": { merged: 18, closed_without_merge: 0, acceptance_rate: 1 },
          dependencies: { merged: 1, closed_without_merge: 0, acceptance_rate: 1 },
        },
      },
    },
    regressions: [],
    summary: { sensors_available: 1, sensors_total: 1, regressions_detected: 0 },
  };

  it("extracts totals and per-category breakdown when available", () => {
    const metrics = normalizeSensorReport(PR_CATEGORY_REPORT);

    expect(metrics.prCategoryBreakdown.available).toBe(true);
    expect(metrics.prCategoryBreakdown.totalPrs).toBe(95);
    expect(metrics.prCategoryBreakdown.totalMerged).toBe(95);
    expect(metrics.prCategoryBreakdown.totalClosedWithoutMerge).toBe(0);
    expect(metrics.prCategoryBreakdown.byCategory).toEqual([
      [
        "tier:trivial",
        {
          merged: 55,
          closedWithoutMerge: 0,
          acceptanceRate: 1,
          totalDecided: 55,
          lowSample: false,
        },
      ],
      [
        "tier:sensitive",
        {
          merged: 18,
          closedWithoutMerge: 0,
          acceptanceRate: 1,
          totalDecided: 18,
          lowSample: false,
        },
      ],
      [
        "dependencies",
        { merged: 1, closedWithoutMerge: 0, acceptanceRate: 1, totalDecided: 1, lowSample: true },
      ],
    ]);
  });

  it("degrades to unavailable without throwing when the sensor key is absent", () => {
    const metrics = normalizeSensorReport({ sensors: {} });
    expect(metrics.prCategoryBreakdown.available).toBe(false);
    expect(metrics.prCategoryBreakdown.totalPrs).toBeNull();
    expect(metrics.prCategoryBreakdown.totalMerged).toBeNull();
    expect(metrics.prCategoryBreakdown.totalClosedWithoutMerge).toBeNull();
    expect(metrics.prCategoryBreakdown.byCategory).toEqual([]);
  });

  it("degrades to unavailable when the collector reports available: false", () => {
    const metrics = normalizeSensorReport({
      sensors: { prCategoryMetrics: { available: false } },
    });
    expect(metrics.prCategoryBreakdown.available).toBe(false);
    expect(metrics.prCategoryBreakdown.totalPrs).toBeNull();
    expect(metrics.prCategoryBreakdown.byCategory).toEqual([]);
  });

  it("tolerates an empty by_category map without throwing", () => {
    const metrics = normalizeSensorReport({
      sensors: {
        prCategoryMetrics: {
          available: true,
          total_prs: 0,
          total_merged: 0,
          total_closed_without_merge: 0,
          by_category: {},
        },
      },
    });
    expect(metrics.prCategoryBreakdown.available).toBe(true);
    expect(metrics.prCategoryBreakdown.byCategory).toEqual([]);
  });

  it("passes unknown/future category keys through untouched without dropping others", () => {
    const metrics = normalizeSensorReport({
      sensors: {
        prCategoryMetrics: {
          available: true,
          total_prs: 3,
          total_merged: 2,
          total_closed_without_merge: 1,
          by_category: {
            "priority:critical": { merged: 1, closed_without_merge: 0, acceptance_rate: 1 },
            "some-future-category": { merged: 1, closed_without_merge: 1, acceptance_rate: 0.5 },
          },
        },
      },
    });
    expect(metrics.prCategoryBreakdown.byCategory).toEqual([
      [
        "priority:critical",
        { merged: 1, closedWithoutMerge: 0, acceptanceRate: 1, totalDecided: 1, lowSample: true },
      ],
      [
        "some-future-category",
        { merged: 1, closedWithoutMerge: 1, acceptanceRate: 0.5, totalDecided: 2, lowSample: true },
      ],
    ]);
  });

  it("does not invent numbers from a malformed category entry", () => {
    const metrics = normalizeSensorReport({
      sensors: {
        prCategoryMetrics: {
          available: true,
          by_category: {
            "tier:trivial": { merged: "fifty-five", closed_without_merge: null },
          },
        },
      },
    });
    expect(metrics.prCategoryBreakdown.byCategory).toEqual([
      [
        "tier:trivial",
        {
          merged: null,
          closedWithoutMerge: null,
          acceptanceRate: null,
          totalDecided: null,
          lowSample: true,
        },
      ],
    ]);
  });

  it("flags lowSample true for a category with a single decided PR (n=1)", () => {
    const metrics = normalizeSensorReport({
      sensors: {
        prCategoryMetrics: {
          available: true,
          by_category: {
            audit: { merged: 0, closed_without_merge: 1, acceptance_rate: 0 },
          },
        },
      },
    });
    const [, stats] = metrics.prCategoryBreakdown.byCategory[0]!;
    expect(stats.totalDecided).toBe(1);
    expect(stats.lowSample).toBe(true);
  });

  it("flags lowSample false at exactly the threshold (n=5)", () => {
    const metrics = normalizeSensorReport({
      sensors: {
        prCategoryMetrics: {
          available: true,
          by_category: {
            "tier:standard": { merged: 3, closed_without_merge: 2, acceptance_rate: 0.6 },
          },
        },
      },
    });
    const [, stats] = metrics.prCategoryBreakdown.byCategory[0]!;
    expect(stats.totalDecided).toBe(5);
    expect(stats.lowSample).toBe(false);
  });

  it("flags lowSample true one below the threshold (n=4)", () => {
    const metrics = normalizeSensorReport({
      sensors: {
        prCategoryMetrics: {
          available: true,
          by_category: {
            "tier:standard": { merged: 2, closed_without_merge: 2, acceptance_rate: 0.5 },
          },
        },
      },
    });
    const [, stats] = metrics.prCategoryBreakdown.byCategory[0]!;
    expect(stats.totalDecided).toBe(4);
    expect(stats.lowSample).toBe(true);
  });

  it("flags lowSample false well above the threshold", () => {
    const metrics = normalizeSensorReport({
      sensors: {
        prCategoryMetrics: {
          available: true,
          by_category: {
            "tier:trivial": { merged: 55, closed_without_merge: 0, acceptance_rate: 1 },
          },
        },
      },
    });
    const [, stats] = metrics.prCategoryBreakdown.byCategory[0]!;
    expect(stats.totalDecided).toBe(55);
    expect(stats.lowSample).toBe(false);
  });
});

describe("normalizeSensorReport — productionHealth", () => {
  // Matches scripts/sensors-registry.mjs's productionHealth registry entry (#9525).
  const report = (productionHealth: unknown) => ({
    generated_at: "2026-11-24T12:00:00.000Z",
    sensors: { productionHealth },
    regressions: [],
  });

  it("extracts per-endpoint status when the sensor is available", () => {
    const metrics = normalizeSensorReport(
      report({
        available: true,
        collected_at: "2026-11-24T06:00:00.000Z",
        endpoints: [
          { name: "api", status: "healthy", http_code: 200, latency_ms: 120 },
          { name: "web", status: "degraded", http_code: 503, latency_ms: null },
        ],
      })
    );
    expect(metrics.productionHealth.available).toBe(true);
    expect(metrics.productionHealth.collectedAt).toBe("2026-11-24T06:00:00.000Z");
    expect(metrics.productionHealth.endpoints).toEqual([
      { name: "api", status: "healthy", httpCode: 200, latencyMs: 120 },
      { name: "web", status: "degraded", httpCode: 503, latencyMs: null },
    ]);
    expect(metrics.productionHealth.healthyCount).toBe(1);
  });

  it("normalizes an unavailable or missing sensor to a safe shape", () => {
    for (const sensor of [{ available: false }, undefined]) {
      const metrics = normalizeSensorReport(report(sensor));
      expect(metrics.productionHealth).toEqual({
        available: false,
        collectedAt: null,
        endpoints: [],
        healthyCount: 0,
      });
    }
  });

  it("drops malformed endpoint entries", () => {
    const metrics = normalizeSensorReport(
      report({ available: true, endpoints: [null, "x", { name: "api", status: "healthy" }] })
    );
    expect(metrics.productionHealth.endpoints).toEqual([
      { name: "api", status: "healthy", httpCode: null, latencyMs: null },
    ]);
  });
});

describe("describeSensorGap e2eStability suite-run reasons (#9861)", () => {
  it("explains no_suite_runs", () => {
    expect(describeSensorGap({ available: false, reason: "no_suite_runs" })).toBe(
      "Recent E2E runs all skipped every suite job, so there is nothing to measure."
    );
  });

  it("explains no_classifiable_runs", () => {
    expect(describeSensorGap({ available: false, reason: "no_classifiable_runs" })).toBe(
      "E2E runs were found, but their job results could not be fetched, so they could not be classified."
    );
  });
});

describe("normalizeSensorReport — sentryErrors (#11515)", () => {
  const report = (sentryErrors: unknown) => ({
    generated_at: "2026-12-09T14:00:00.000Z",
    sensors: { sentryErrors },
    regressions: [],
  });
  const row = (projects: unknown, collected_at = "2026-12-09T13:30:00.000Z") => ({
    available: true,
    collected_at,
    window_days: 7,
    projects,
  });

  it("extracts each project's count, the window and the collection time", () => {
    const { sentryErrors } = normalizeSensorReport(
      report(
        row([
          { project: "users-api", errors: 42 },
          { project: "hospitality", errors: 0 },
        ])
      )
    );
    expect(sentryErrors.available).toBe(true);
    expect(sentryErrors.unavailableReason).toBeNull();
    expect(sentryErrors.windowDays).toBe(7);
    expect(sentryErrors.collectedAt).toBe("2026-12-09T13:30:00.000Z");
    expect(sentryErrors.projects).toEqual([
      { project: "users-api", errors: 42, change: null },
      { project: "hospitality", errors: 0, change: null },
    ]);
    expect(sentryErrors.previousCollectedAt).toBeNull();
  });

  it("states the change since the previous collection, matched by project", () => {
    const { sentryErrors } = normalizeSensorReport(
      report({
        ...row([
          { project: "users-api", errors: 5 },
          { project: "agent-api", errors: 2 },
          { project: "new-project", errors: 9 },
        ]),
        previous: {
          collected_at: "2026-12-08T13:30:00.000Z",
          projects: [
            { project: "users-api", errors: 8 },
            { project: "agent-api", errors: 2 },
          ],
        },
      })
    );
    expect(sentryErrors.previousCollectedAt).toBe("2026-12-08T13:30:00.000Z");
    expect(sentryErrors.projects.map((p) => [p.project, p.change])).toEqual([
      ["users-api", -3],
      ["agent-api", 0],
      // Absent from the previous collection: not a change from zero.
      ["new-project", null],
    ]);
  });

  it("drops rows without a project name or a finite count instead of showing zero", () => {
    const { sentryErrors } = normalizeSensorReport(
      report(
        row([
          { project: "ok", errors: 1 },
          { errors: 4 },
          { project: "nan", errors: "3" },
          { project: "inf", errors: Number.POSITIVE_INFINITY },
          null,
        ])
      )
    );
    expect(sentryErrors.projects).toEqual([{ project: "ok", errors: 1, change: null }]);
  });

  it("explains the registry's summary_missing reason", () => {
    const { sentryErrors } = normalizeSensorReport(
      report({ available: false, reason: "summary_missing" })
    );
    expect(sentryErrors.available).toBe(false);
    expect(sentryErrors.projects).toEqual([]);
    expect(sentryErrors.unavailableReason).toBe(
      "Needs a row from the daily Sentry error counts workflow; this report found none."
    );
  });

  it("keeps that explanation off the other sensors that share the summary_missing code", () => {
    // auditCoverage and mutationScore return the same code (scripts/sensors-registry.mjs).
    expect(describeSensorGap({ available: false, reason: "summary_missing" })).toBe(
      "summary_missing"
    );
  });

  it("is an empty unavailable view when the sensor is absent from the report", () => {
    expect(normalizeSensorReport(report(undefined)).sentryErrors).toEqual({
      available: false,
      unavailableReason: null,
      collectedAt: null,
      windowDays: null,
      projects: [],
      previousCollectedAt: null,
    });
  });
});

describe("agentCost sensor tells a missing dollar cost from an empty window (#14123)", () => {
  const activity = {
    available: true,
    spend_7d_usd: 0,
    sessions_7d: 0,
    queue: { sessions_7d: 28, tokens_7d: 1391799, cost_7d_usd: null },
  };
  const report = (agentCost: Record<string, unknown>, coverage: number | null = 0) => ({
    sensors: {
      agentCost,
      queueEfficiency:
        coverage === null
          ? { available: false }
          : { available: true, sub_metrics: { cost_coverage_n: coverage } },
    },
    summary: { sensors_available: 2, sensors_total: 2 },
  });
  const NOTE =
    "No dollar cost recorded this window (queue workers record tokens without dollar cost; local agent runs write spend separately).";

  it.each([0, null, 4])(
    "stays Available with a note whatever Queue efficiency reports (coverage %s)",
    (coverage) => {
      const metrics = normalizeSensorReport(report(activity, coverage));
      const [, sensor] = metrics.sensorEntries.find(([key]) => key === "agentCost")!;
      expect(sensor.available).toBe(true);
      expect(describeSensorNote("agentCost", sensor)).toBe(NOTE);
      expect(metrics.sensorsAvailable).toBe(2);
    }
  );

  const UNREADABLE =
    "Broken instrumentation: queue telemetry could not be read, so queue usage is unknown.";
  const MISSING = "319 of 347 queue telemetry rows from the last 7 days carry no tokens or cost.";
  const partial = { sessions_7d: 28, sessions_without_usage_7d: 319 };

  it.each([
    [
      "rows lack usage and there is no cost",
      { ...activity, queue: { ...partial, cost_7d_usd: null } },
      `${NOTE} ${MISSING}`,
    ],
    [
      "rows lack usage beside a cost",
      { ...activity, queue: { ...partial, cost_7d_usd: 1.5 } },
      MISSING,
    ],
    [
      "no queue row has usage",
      { available: true, spend_7d_usd: 2, queue_rows_without_usage_7d: 3 },
      "3 of 3 queue telemetry rows from the last 7 days carry no tokens or cost.",
    ],
    [
      "most queue rows lack usage beside local spend",
      { available: true, spend_7d_usd: 2, queue_rows_without_usage_7d: 2, queue_rows_7d: 3 },
      "2 of 3 queue telemetry rows from the last 7 days carry no tokens or cost.",
    ],
    [
      "the queue store is unreadable",
      { available: true, spend_7d_usd: 0, queue_telemetry_unreadable: true },
      UNREADABLE,
    ],
  ])("stays Available and says so when %s", (_label, sensor, note) => {
    expect(describeSensorNote("agentCost", sensor)).toBe(note);
  });

  it.each([
    ["queue rows carry a cost", { ...activity, queue: { cost_7d_usd: 1.5 } }],
    ["agent-core runs carry a cost", { ...activity, spend_7d_usd: 2 }],
  ])("has no note when %s", (_label, sensor) => {
    expect(describeSensorNote("agentCost", sensor)).toBeNull();
  });

  it.each([
    [
      "no_activity_in_window",
      "No data this window: no agent runs were recorded in the last 7 days.",
    ],
    [
      "usage_not_recorded",
      "Usage not recorded: queue telemetry has rows from the last 7 days, but none carries tokens or cost.",
    ],
    ["queue_telemetry_unreadable", UNREADABLE],
    [
      "usage_mostly_missing",
      "Usage mostly missing: more than half of the queue runs recorded in the last 7 days carry no tokens or cost.",
    ],
  ])("explains %s", (reason, text) => {
    expect(describeSensorNote("agentCost", { available: false, reason })).toBe(text);
  });
});

describe("ccusageCost sensor explains unavailable state (#13094)", () => {
  const ccusageCost = (metrics: ReturnType<typeof normalizeSensorReport>) =>
    metrics.sensorEntries.find(([key]) => key === "ccusageCost")?.[1] ?? {};

  it("explains ccusage_unavailable and no_ccusage_data reason codes", () => {
    expect(describeSensorGap({ available: false, reason: "ccusage_unavailable" })).toBe(
      "Needs local Claude Code session logs via ccusage; scheduled CI runs do not have them."
    );
    expect(describeSensorGap({ available: false, reason: "no_ccusage_data" })).toBe(
      "ccusage ran, but returned no Claude Code session usage rows for this environment."
    );
  });

  it("adds a ccusage_unavailable reason when an unavailable ccusageCost report omits one", () => {
    const metrics = normalizeSensorReport({
      sensors: { ccusageCost: { available: false } },
      summary: { sensors_available: 0, sensors_total: 1 },
    });
    const sensor = ccusageCost(metrics);
    expect(sensor.available).toBe(false);
    expect(describeSensorGap(sensor)).toBe(
      "Needs local Claude Code session logs via ccusage; scheduled CI runs do not have them."
    );
    expect(metrics.sensorsAvailable).toBe(0);
  });

  it("preserves an explicit reason emitted by collect-ccusage.mjs", () => {
    const sensor = ccusageCost(
      normalizeSensorReport({
        sensors: { ccusageCost: { available: false, reason: "no_ccusage_data" } },
      })
    );
    expect(describeSensorGap(sensor)).toBe(
      "ccusage ran, but returned no Claude Code session usage rows for this environment."
    );
  });
});
