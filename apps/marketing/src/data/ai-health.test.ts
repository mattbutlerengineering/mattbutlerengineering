import { describe, it, expect } from "vitest";
import {
  formatSensorStatus,
  getSensorVariant,
  formatPercent,
  formatTimestamp,
  describeSensorGap,
  normalizeSensorReport,
  toLighthouseScore,
  type SensorReport,
} from "./ai-health.js";
import { REAL_LIGHTHOUSE_SENSOR } from "./lighthouse-sensor.fixture.js";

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

describe("toLighthouseScore (#9656)", () => {
  it("turns a 0-1 score into a 0-100 value with Lighthouse's own band", () => {
    expect(toLighthouseScore(1)).toEqual({ value: 100, band: "good" });
    expect(toLighthouseScore(0.9)).toEqual({ value: 90, band: "good" });
    expect(toLighthouseScore(0.89)).toEqual({ value: 89, band: "needs-improvement" });
    expect(toLighthouseScore(0.5)).toEqual({ value: 50, band: "needs-improvement" });
    expect(toLighthouseScore(0.49)).toEqual({ value: 49, band: "poor" });
    expect(toLighthouseScore(0)).toEqual({ value: 0, band: "poor" });
  });

  it("does not round a low score into a passing one", () => {
    expect(toLighthouseScore(0.63)).toEqual({ value: 63, band: "needs-improvement" });
    // The band is read from the number shown, so the two can never disagree.
    expect(toLighthouseScore(0.894)).toEqual({ value: 89, band: "needs-improvement" });
  });

  it("reports a missing or out-of-range score as not measured, never as zero", () => {
    for (const raw of [undefined, null, "0.9", Number.NaN, -0.1, 1.5]) {
      expect(toLighthouseScore(raw)).toBeNull();
    }
  });
});

describe("normalizeSensorReport — lighthouse (#9656)", () => {
  const report = (lighthouse: unknown) => ({
    generated_at: "2026-11-28T04:45:56.769Z",
    sensors: { lighthouse },
    regressions: [],
  });

  it("extracts every measured route, the collection date and the low scores from a real row", () => {
    const { lighthouse } = normalizeSensorReport(report(REAL_LIGHTHOUSE_SENSOR));
    expect(lighthouse.available).toBe(true);
    expect(lighthouse.unavailableReason).toBeNull();
    expect(lighthouse.collectedOn).toBe("2026-11-23");
    expect(lighthouse.routes.map((r) => r.url)).toEqual([
      "/acmm.html",
      "/rialto/index.html",
      "/ai-health.html",
      "/rialto/demos/index.html",
      "/index.html",
      "/metrics.html",
      "/shipped.html",
    ]);
    expect(lighthouse.routes[0]).toEqual({
      url: "/acmm.html",
      performance: { value: 99, band: "good" },
      a11y: { value: 100, band: "good" },
      "best-practices": { value: 100, band: "good" },
      seo: { value: 63, band: "needs-improvement" },
    });
    expect(lighthouse.belowGood).toEqual([
      { label: "SEO", urls: ["/acmm.html", "/ai-health.html", "/metrics.html", "/shipped.html"] },
    ]);
  });

  it("keeps a category the row did not score as null", () => {
    const { lighthouse } = normalizeSensorReport(
      report({
        available: true,
        surfaces: [{ url: "/index.html", scores: { performance: 0.42 }, last_audit: "2026-11-16" }],
      })
    );
    expect(lighthouse.routes).toEqual([
      {
        url: "/index.html",
        performance: { value: 42, band: "poor" },
        a11y: null,
        "best-practices": null,
        seo: null,
      },
    ]);
    expect(lighthouse.belowGood).toEqual([{ label: "Performance", urls: ["/index.html"] }]);
  });

  it("drops malformed surfaces", () => {
    const { lighthouse } = normalizeSensorReport(
      report({ available: true, surfaces: [null, "x", { scores: { seo: 1 } }] })
    );
    expect(lighthouse.routes).toEqual([]);
    expect(lighthouse.collectedOn).toBeNull();
  });

  it.each(["", "n/a", "2026-13-45"])(
    "drops a collection date that is not a date (%j), so the caption cannot throw",
    (lastAudit) => {
      const { lighthouse } = normalizeSensorReport(
        report({
          available: true,
          surfaces: [{ url: "/index.html", scores: { seo: 1 }, last_audit: lastAudit }],
        })
      );
      expect(lighthouse.routes).toHaveLength(1);
      expect(lighthouse.collectedOn).toBeNull();
    }
  );

  describe("trend since the previous collection (#10350)", () => {
    const current = [
      {
        url: "/a.html",
        scores: { performance: 0.9, a11y: 1, seo: 0.63 },
        last_audit: "2026-11-23",
      },
      { url: "/new.html", scores: { performance: 0.8 }, last_audit: "2026-11-23" },
    ];
    const withPrevious = (previous: unknown) =>
      normalizeSensorReport(report({ available: true, surfaces: current, previous })).lighthouse;

    it("has no trend with one collection", () => {
      expect(withPrevious(undefined).trend).toBeNull();
    });

    it("states the change per matched route and category in points", () => {
      const { trend } = withPrevious({
        collected_on: "2026-11-16",
        surfaces: [{ url: "/a.html", scores: { performance: 0.99, a11y: 1, seo: 0.63 } }],
      });
      expect(trend?.previousOn).toBe("2026-11-16");
      expect(trend?.changes["/a.html"]).toEqual({ performance: -9, a11y: 0, seo: 0 });
    });

    it("gives a route with no earlier score no change, and lists it as new", () => {
      const { trend } = withPrevious({
        collected_on: "2026-11-16",
        surfaces: [{ url: "/a.html", scores: { performance: 0.99 } }],
      });
      expect(trend?.changes["/new.html"]).toBeUndefined();
      expect(trend?.newRoutes).toEqual(["/new.html"]);
    });

    it("lists a route that was dropped since the previous collection", () => {
      const { trend } = withPrevious({
        collected_on: "2026-11-16",
        surfaces: [
          { url: "/a.html", scores: { performance: 0.99 } },
          { url: "/gone.html", scores: { performance: 0.5 } },
        ],
      });
      expect(trend?.droppedRoutes).toEqual(["/gone.html"]);
    });

    it("gives no change for a category unscored on either side", () => {
      const { trend } = withPrevious({
        collected_on: "2026-11-16",
        surfaces: [{ url: "/a.html", scores: { performance: 0.99, seo: 0.5 } }],
      });
      // a11y unscored before; seo scored before, but present now: change; best-practices unscored both.
      expect(trend?.changes["/a.html"]).toEqual({ performance: -9, seo: 13 });
      const reverse = normalizeSensorReport(
        report({
          available: true,
          surfaces: [{ url: "/a.html", scores: { performance: 0.9 } }],
          previous: {
            collected_on: "2026-11-16",
            surfaces: [{ url: "/a.html", scores: { performance: 0.9, seo: 0.5 } }],
          },
        })
      ).lighthouse.trend;
      expect(reverse?.changes["/a.html"]).toEqual({ performance: 0 });
    });

    describe("scores that could not be compared (#10359)", () => {
      const trendOf = (surfaces: unknown, previousSurfaces: unknown) =>
        normalizeSensorReport(
          report({
            available: true,
            surfaces,
            previous: { collected_on: "2026-11-16", surfaces: previousSurfaces },
          })
        ).lighthouse.trend;

      it("names a category scored now that had no score before, apart from the compared ones", () => {
        const trend = trendOf(
          [{ url: "/a.html", scores: { performance: 0.9, seo: 0.63 } }],
          [{ url: "/a.html", scores: { performance: 0.9 } }]
        );
        expect(trend?.changes).toEqual({ "/a.html": { performance: 0 } });
        expect(trend?.newlyScored).toEqual({ "/a.html": { seo: 63 } });
      });

      it("compares nothing and newly scores nothing when no route matches", () => {
        const trend = trendOf(
          [{ url: "/new.html", scores: { performance: 0.8 } }],
          [{ url: "/gone.html", scores: { performance: 0.5 } }]
        );
        expect(trend?.changes).toEqual({});
        expect(trend?.newlyScored).toEqual({});
        expect(trend?.noLongerScored).toEqual({});
        expect(trend?.newRoutes).toEqual(["/new.html"]);
        expect(trend?.droppedRoutes).toEqual(["/gone.html"]);
      });

      it("names a category scored before that has no score now, with the score it had", () => {
        const trend = trendOf(
          [{ url: "/a.html", scores: { performance: 0.9 } }],
          [{ url: "/a.html", scores: { performance: 0.9, seo: 0.63 } }]
        );
        expect(trend?.changes).toEqual({ "/a.html": { performance: 0 } });
        expect(trend?.newlyScored).toEqual({});
        expect(trend?.noLongerScored).toEqual({ "/a.html": { seo: 63 } });
      });

      it("keeps newly scored and no longer scored categories apart on one route", () => {
        const trend = trendOf(
          [{ url: "/a.html", scores: { performance: 0.9, a11y: 1 } }],
          [{ url: "/a.html", scores: { performance: 0.9, seo: 0.63 } }]
        );
        expect(trend?.changes).toEqual({ "/a.html": { performance: 0 } });
        expect(trend?.newlyScored).toEqual({ "/a.html": { a11y: 100 } });
        expect(trend?.noLongerScored).toEqual({ "/a.html": { seo: 63 } });
      });

      it("compares nothing when a matched route only lost categories", () => {
        const trend = trendOf(
          [{ url: "/a.html", scores: {} }],
          [{ url: "/a.html", scores: { performance: 0.9, seo: 0.63 } }]
        );
        expect(trend?.changes).toEqual({ "/a.html": {} });
        expect(trend?.newlyScored).toEqual({});
        expect(trend?.noLongerScored).toEqual({ "/a.html": { performance: 90, seo: 63 } });
      });
    });

    it.each([
      { name: "previous is a string", previous: "x", expected: null },
      {
        name: "previous surfaces are not route records",
        previous: { surfaces: [null, 5, { url: 1 }] },
        expected: null,
      },
      {
        name: "previous date is not a date",
        previous: {
          collected_on: "garbage",
          surfaces: [{ url: "/a.html", scores: { performance: 0.99 } }],
        },
        expected: {
          previousOn: null,
          changes: { "/a.html": { performance: -9 } },
          newlyScored: { "/a.html": { a11y: 100, seo: 63 } },
          noLongerScored: {},
          newRoutes: ["/new.html"],
          droppedRoutes: [],
        },
      },
      {
        name: "previous scores are strings",
        previous: {
          collected_on: "2026-11-16",
          surfaces: [{ url: "/a.html", scores: { performance: "0.9" } }],
        },
        expected: {
          previousOn: "2026-11-16",
          changes: { "/a.html": {} },
          newlyScored: { "/a.html": { performance: 90, a11y: 100, seo: 63 } },
          noLongerScored: {},
          newRoutes: ["/new.html"],
          droppedRoutes: [],
        },
      },
    ])("does not throw when $name (#10359)", ({ previous, expected }) => {
      expect(withPrevious(previous).trend).toEqual(expected);
    });
  });

  it("explains the registry's summary_missing reason", () => {
    const { lighthouse } = normalizeSensorReport(
      report({ available: false, reason: "summary_missing" })
    );
    expect(lighthouse.available).toBe(false);
    expect(lighthouse.routes).toEqual([]);
    expect(lighthouse.unavailableReason).toBe(
      "Needs a summary row from the weekly Lighthouse workflow; this report found none."
    );
  });

  it("keeps that explanation off the other sensors that share the summary_missing code", () => {
    // auditCoverage and mutationScore return the same code (scripts/sensors-registry.mjs).
    expect(describeSensorGap({ available: false, reason: "summary_missing" })).toBe(
      "summary_missing"
    );
  });

  it("falls back to the sensor's note, and to no reason when it gave none", () => {
    expect(
      normalizeSensorReport(report({ available: false, note: "needs first run" })).lighthouse
        .unavailableReason
    ).toBe("needs first run");
    for (const sensor of [{ available: false }, undefined]) {
      expect(normalizeSensorReport(report(sensor)).lighthouse).toEqual({
        available: false,
        unavailableReason: null,
        collectedOn: null,
        routes: [],
        trend: null,
        belowGood: [],
      });
    }
  });
});
