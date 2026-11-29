/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { AiHealthPage } from "./AiHealthPage.js";
import { REAL_LIGHTHOUSE_SENSOR } from "../data/lighthouse-sensor.fixture.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Card: ({ children, className }: any) => <div className={className}>{children}</div>,
  Badge: ({ children, variant }: any) => <span data-variant={variant}>{children}</span>,
  // Same markup as rialto's Table: column headers, then one row of cells per
  // data row, each through the column's `render`.
  Table: ({ columns, data, rowKey }: any) => (
    <table>
      <thead>
        <tr>
          {columns.map((col: any) => (
            <th key={col.key} role="columnheader">
              {col.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.map((row: any) => (
          <tr key={rowKey(row)}>
            {columns.map((col: any) => (
              <td key={col.key}>{col.render ? col.render(row) : row[col.key]}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  ),
  Heading: ({ children }: any) => <h2>{children}</h2>,
  // Rialto's real Text extends HTMLAttributes and spreads the rest, so the
  // mock must too — dropping them silently swallowed a `data-testid` (#5619).
  Text: ({ children, className, ...rest }: any) => (
    <span className={className} {...rest}>
      {children}
    </span>
  ),
  Spinner: ({ size }: any) => <div data-testid="spinner" data-size={size} />,
  Alert: ({
    children,
    variant,
    title,
    className,
  }: {
    children?: React.ReactNode;
    variant?: string;
    title?: string;
    className?: string;
  }) => (
    <div role="alert" data-variant={variant} className={className}>
      {title && <strong>{title}</strong>}
      {children}
    </div>
  ),
}));

vi.mock("./AiHealthPage.module.css", () => ({
  default: {
    container: "container",
    header: "header",
    subtitle: "subtitle",
    meta: "meta",
    error: "error",
    loading: "loading",
    section: "section",
    statGrid: "statGrid",
    statCard: "statCard",
    statLabel: "statLabel",
    statValue: "statValue",
    statValueText: "statValueText",
    statNote: "statNote",
    panelNote: "panelNote",
    sensorGrid: "sensorGrid",
    sensorRow: "sensorRow",
    sensorName: "sensorName",
    sensorBadge: "sensorBadge",
    jsonLink: "jsonLink",
    staleBanner: "staleBanner",
  },
}));

/** Builds an ISO timestamp `hoursAgo` hours before now — keeps staleness tests independent of wall-clock date. */
function isoHoursAgo(hoursAgo: number): string {
  return new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString();
}

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

beforeEach(() => {
  vi.clearAllMocks();
});

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

function renderPage() {
  const Wrapper = createWrapper();
  return render(
    <Wrapper>
      <AiHealthPage />
    </Wrapper>
  );
}

// Matches scripts/build-sensor-report.mjs's buildReport() output — the real
// shape written to apps/marketing/public/sensor-report.json.
const MOCK_REPORT = {
  generated_at: "2026-05-09T05:48:08.683Z",
  sensors: {
    acmm: { available: true, level: 6, criteria_met: 99, criteria_total: 100 },
    ciHealth: { available: true, pass_rate_pct: 95, completed: 10 },
    prMetrics: { available: true, latest: { merged: 16 } },
    issues: { available: true, created_7d: 20, closed_7d: 14, queue_depth: 3 },
    lighthouse: { available: false, note: "needs first run" },
    sentry: { available: true, totalIssues: 0, errorCount: 0, note: "healthy" },
    agentCost: { available: true, sessions: 5 },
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
    },
  },
  regressions: [],
  summary: { sensors_available: 7, sensors_total: 8, regressions_detected: 0, status: "healthy" },
};

describe("AiHealthPage", () => {
  it("throws when rendered outside a QueryClientProvider", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<AiHealthPage />)).toThrow(/QueryClient/i);
    consoleError.mockRestore();
  });

  it("renders loading spinner initially", () => {
    mockFetch.mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByText("AI Health Dashboard")).toBeInTheDocument();
    expect(screen.getByTestId("spinner")).toBeInTheDocument();
  });

  it("renders error when fetch fails", async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/Error loading.*Network error/)).toBeInTheDocument();
    });
  });

  it("renders error when response is not ok", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404 });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/Error loading.*404/)).toBeInTheDocument();
    });
  });

  it("fetches /sensor-report.json", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(
        "/sensor-report.json",
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
    );
  });

  it("renders key metric cards on success", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("CI Pass Rate")).toBeInTheDocument();
      expect(screen.getByText("95%")).toBeInTheDocument();
      expect(screen.getByText("PRs Merged (30d)")).toBeInTheDocument();
      expect(screen.getByText("16")).toBeInTheDocument();
    });
  });

  // #8632: prMetrics.latest.date only updates weekly while every other Key
  // Metrics tile (and the stale-report banner) is effectively daily — a
  // date up to ~7 days old next to fresher metrics read as a data-quality
  // bug on the live site audit, even though the date itself was accurate.
  // Disclosing the cadence inline explains the gap instead of just showing
  // a plain date that "disagrees with the data shown".
  it("discloses the weekly refresh cadence next to the prMetrics snapshot date (#8632)", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_REPORT,
        sensors: {
          ...MOCK_REPORT.sensors,
          prMetrics: { available: true, latest: { merged: 16, date: "2026-11-02" } },
        },
      }),
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/snapshot as of 2026-11-02/)).toBeInTheDocument();
    });
    expect(screen.getByText(/updates weekly/i)).toBeInTheDocument();
  });

  it("renders issues ready count", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Issues Ready")).toBeInTheDocument();
      expect(screen.getByText("3")).toBeInTheDocument();
    });
  });

  it("renders sensor availability table", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Sensor Status")).toBeInTheDocument();
      expect(screen.getByText("ACMM maturity")).toBeInTheDocument();
      expect(screen.getByText("CI health")).toBeInTheDocument();
      expect(screen.getByText("Sentry")).toBeInTheDocument();
      expect(screen.queryByText("ciHealth")).not.toBeInTheDocument();
    });
  });

  // #10349: these badges passed `color`, which rialto's Badge does not have, so
  // every one rendered neutral. An unavailable sensor is a measurement gap the
  // page explains (describeSensorGap), not an outage, hence warning, not error.
  it("gives available sensors the success variant and unavailable ones warning", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    await waitFor(() => {
      const availableBadges = screen.getAllByText("Available");
      // Sensor Status rows plus the Review Burden, Production Health and PR Categories panels.
      const unavailableBadges = screen.getAllByText("Unavailable");
      expect(availableBadges.length).toBeGreaterThan(0);
      expect(unavailableBadges.length).toBeGreaterThanOrEqual(4);
      for (const badge of availableBadges) expect(badge).toHaveAttribute("data-variant", "success");
      for (const badge of unavailableBadges) {
        expect(badge).toHaveAttribute("data-variant", "warning");
      }
    });
  });

  it("gives the Queue Efficiency and ACMM unavailable badges and each endpoint status a variant (#10349)", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_REPORT,
        sensors: {
          ...MOCK_REPORT.sensors,
          acmm: { available: false },
          queueEfficiency: { available: false },
          productionHealth: {
            available: true,
            endpoints: [
              { name: "api-health", status: "healthy", http_code: 200, latency_ms: 120 },
              { name: "marketing-site", status: "unreachable", http_code: null, latency_ms: null },
              { name: "users-health", status: "degraded", http_code: 200, latency_ms: 80 },
            ],
          },
        },
      }),
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("healthy")).toHaveAttribute("data-variant", "success");
    });
    // The collector's own vocabulary (scripts/check-endpoint.mjs): a degraded endpoint is a
    // warning, as on the Status page; every other non-healthy value is a failure.
    expect(screen.getByText("unreachable")).toHaveAttribute("data-variant", "error");
    expect(screen.getByText("degraded")).toHaveAttribute("data-variant", "warning");
    // Two Sensor Status rows, the Queue Efficiency and ACMM panels, Review Burden, PR Categories.
    const unavailableBadges = screen.getAllByText("Unavailable");
    expect(unavailableBadges.length).toBeGreaterThanOrEqual(6);
    for (const badge of unavailableBadges) expect(badge).toHaveAttribute("data-variant", "warning");
  });

  it("says why an unavailable sensor is unavailable instead of a bare badge (#7581)", async () => {
    const report = {
      ...MOCK_REPORT,
      sensors: {
        ...MOCK_REPORT.sensors,
        lighthouse: { available: false, reason: "inventory_missing" },
        mutationScore: { available: false, state: "report-missing" },
        e2eStability: { available: false, reason: "no_resolvable_runs" },
        flakyTests: { available: false, error: "gh-client: no gh binary" },
      },
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => report });
    renderPage();
    // Scoped to the status list: the Lighthouse panel states its own reason too (#9656).
    const list = within(await screen.findByTestId("sensor-status-list"));
    expect(list.getByText(/local \/site-audit run/)).toBeInTheDocument();
    expect(list.getByText(/Mutation Testing workflow/)).toBeInTheDocument();
    expect(list.getByText(/not present in this checkout/)).toBeInTheDocument();
    expect(list.getByText(/gh-client: no gh binary/)).toBeInTheDocument();
  });

  it("renders an explicit As of timestamp", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/As of/)).toBeInTheDocument();
      expect(screen.getByText(/May/)).toBeInTheDocument();
    });
  });

  it("renders As of with time and timezone, deterministic near midnight UTC (#9814)", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ ...MOCK_REPORT, generated_at: "2026-11-26T23:58:00.000Z" }),
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/As of November 26, 2026.*11:58 PM UTC/)).toBeInTheDocument();
    });
  });

  it("renders an empty state when there are no active regressions (#9814)", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Active Regressions")).toBeInTheDocument();
    });
    expect(screen.getByText("No active regressions since last run")).toBeInTheDocument();
  });

  it("says which figures are weekly and where the removed panels went (#9937, #9957)", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    const note = await screen.findByTestId("ai-health-freshness-note");
    expect(note).toHaveTextContent(/weekly count with its own date/);
    expect(note).toHaveTextContent(/no separate Review Coverage or SDLC Speed panel/);
    expect(note).toHaveTextContent(/does not show a review coverage figure/);
    expect(note).not.toHaveTextContent(/Review Burden/);
    expect(note).toHaveTextContent(/Eval Pass Rate is on the metrics page/);
    expect(within(note).getByRole("link", { name: "metrics page" })).toHaveAttribute(
      "href",
      "/metrics"
    );
  });

  it("renders link to raw JSON", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    await waitFor(() => {
      const link = screen.getByText("View raw JSON");
      expect(link).toHaveAttribute("href", "/sensor-report.json");
    });
  });

  // #3659 regression guard: scripts/sensor-report.mjs now writes the newer
  // buildReport() schema (generated_at/ciHealth/prMetrics.latest/summary.sensors_*)
  // to this page's data source. Full migration is tracked separately (#3660);
  // this only asserts the page degrades to placeholders instead of throwing.
  const NEW_SCHEMA_REPORT = {
    generated_at: "2026-08-02T20:06:07.196Z",
    period: { start: "2026-07-26", end: "2026-08-02" },
    sensors: {
      acmm: { available: true, level: 5, criteria_met: 95, criteria_total: 114 },
      ciHealth: { available: true, pass_rate_pct: 72, passed: 21, completed: 29 },
      prMetrics: { available: true, latest: { merged: 65 }, entry_count: 2 },
      issues: { available: true, created_7d: 50, closed_7d: 16, queue_depth: 27 },
    },
    regressions: [
      { sensor: "ciHealth", metric: "pass_rate_pct", current: 72, previous: 89, delta: -17 },
    ],
    summary: { sensors_available: 11, sensors_total: 15, regressions_detected: 1 },
  };

  it("renders the new buildReport() schema shape without throwing", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => NEW_SCHEMA_REPORT });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("AI Health Dashboard")).toBeInTheDocument();
      expect(screen.getByText("Sensor Status")).toBeInTheDocument();
      expect(screen.getByText("CI health")).toBeInTheDocument();
    });
  });

  it("falls back to placeholders for fields the new schema renamed", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => NEW_SCHEMA_REPORT });
    renderPage();
    await waitFor(() => {
      // sensors.ci doesn't exist under the new schema (renamed to ciHealth
      // with different field names) — old-shape reads must not throw.
      expect(screen.getByText("CI Pass Rate")).toBeInTheDocument();
    });
  });

  it("renders new-schema regression objects as readable labels, not [object Object]", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => NEW_SCHEMA_REPORT });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Active Regressions")).toBeInTheDocument();
      expect(screen.getByText("CI health · Pass rate pct")).toBeInTheDocument();
    });
  });

  describe("Queue Efficiency panel", () => {
    it("renders composite score and sub-metrics when the sensor is available", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Queue Efficiency")).toBeInTheDocument();
        expect(screen.getByText("0.95")).toBeInTheDocument();
        expect(screen.getByText("87.5%")).toBeInTheDocument();
        expect(screen.getByText("$1.20")).toBeInTheDocument();
        expect(screen.getByText("0.6h")).toBeInTheDocument();
      });
    });

    it("renders size-tier distribution counts", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("size:xs")).toBeInTheDocument();
        expect(screen.getByText("12")).toBeInTheDocument();
        expect(screen.getByText("size:m")).toBeInTheDocument();
        expect(screen.getByText("9")).toBeInTheDocument();
      });
    });

    // #8632: a bare "—" with no reason read as a data-quality bug on the
    // live site audit. cost_per_issue_usd is null whenever no PR in the
    // window had a matched telemetry cost row (collect-queue-efficiency.mjs
    // computeWindowMetrics) — name that instead of showing an unexplained dash.
    it("explains instead of showing a bare dash when no PR cost data matched this window (#8632)", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...MOCK_REPORT,
          sensors: {
            ...MOCK_REPORT.sensors,
            queueEfficiency: {
              ...MOCK_REPORT.sensors.queueEfficiency,
              sub_metrics: {
                ...MOCK_REPORT.sensors.queueEfficiency.sub_metrics,
                cost_per_issue_usd: null,
              },
            },
          },
        }),
      });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Cost / Issue")).toBeInTheDocument();
      });
      expect(screen.getByText(/no PR cost data matched this window/i)).toBeInTheDocument();
    });

    // #9016: the live site audit still flagged this card even after #8632 —
    // the bare "—" placeholder was still the rendered *value*, with the
    // explanation only in a note underneath. The value slot itself must
    // never be a bare dash when cost data is missing.
    it("never renders a bare placeholder dash for Cost / Issue when no PR cost data matched this window (#9016)", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...MOCK_REPORT,
          sensors: {
            ...MOCK_REPORT.sensors,
            queueEfficiency: {
              ...MOCK_REPORT.sensors.queueEfficiency,
              sub_metrics: {
                ...MOCK_REPORT.sensors.queueEfficiency.sub_metrics,
                cost_per_issue_usd: null,
              },
            },
          },
        }),
      });
      renderPage();
      const costLabel = await screen.findByText("Cost / Issue");
      const costCard = costLabel.closest(".statCard");
      expect(costCard).not.toBeNull();
      expect(within(costCard as HTMLElement).queryByText("—")).not.toBeInTheDocument();
      expect(
        within(costCard as HTMLElement).getByText(/no PR cost data matched this window/i)
      ).toBeInTheDocument();
    });

    it("says Cost / Issue is not instrumented yet when cost coverage is 0 (#9814)", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...MOCK_REPORT,
          sensors: {
            ...MOCK_REPORT.sensors,
            queueEfficiency: {
              ...MOCK_REPORT.sensors.queueEfficiency,
              sub_metrics: {
                ...MOCK_REPORT.sensors.queueEfficiency.sub_metrics,
                cost_per_issue_usd: null,
                cost_coverage_n: 0,
              },
            },
          },
        }),
      });
      renderPage();
      const costLabel = await screen.findByText("Cost / Issue");
      const costCard = costLabel.closest(".statCard") as HTMLElement;
      expect(within(costCard).getByText("Not instrumented yet (#5627)")).toBeInTheDocument();
      expect(within(costCard).queryByText(/no PR cost data matched/i)).not.toBeInTheDocument();
    });

    it("renders a graceful not-available state when the sensor is missing", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => NEW_SCHEMA_REPORT });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Queue Efficiency")).toBeInTheDocument();
        expect(screen.getByText("Queue efficiency")).toBeInTheDocument();
      });
      expect(screen.queryByText("Composite Score")).not.toBeInTheDocument();
    });
  });

  it("no longer renders a Domain Activity panel — the collector was retired (#5561)", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Review Burden")).toBeInTheDocument();
    });
    expect(screen.queryByText("Domain Activity")).not.toBeInTheDocument();
    expect(screen.queryByTestId("domain-activity-panel")).not.toBeInTheDocument();
  });

  describe("ACMM Maturity panel", () => {
    it("renders level, level name, and criteria-detected stats when available", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...MOCK_REPORT,
          sensors: {
            ...MOCK_REPORT.sensors,
            acmm: {
              available: true,
              level: 5,
              level_name: "Semi-Automated",
              criteria_met: 96,
              criteria_total: 99,
              capped: false,
              failing_gates: [],
            },
          },
        }),
      });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("ACMM Maturity")).toBeInTheDocument();
        expect(screen.getByText("Level 5")).toBeInTheDocument();
        expect(screen.getByText("Semi-Automated")).toBeInTheDocument();
        expect(screen.getByText("96/99")).toBeInTheDocument();
      });
    });

    it("renders a graceful not-available state when the sensor is missing", async () => {
      const { acmm: _acmm, ...restSensors } = NEW_SCHEMA_REPORT.sensors;
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...NEW_SCHEMA_REPORT, sensors: restSensors }),
      });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("ACMM Maturity")).toBeInTheDocument();
        expect(screen.getByText("ACMM maturity")).toBeInTheDocument();
      });
      expect(screen.queryByText("Criteria Detected")).not.toBeInTheDocument();
    });

    it("shows a warning alert naming each failing gate's description when capped", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...MOCK_REPORT,
          sensors: {
            ...MOCK_REPORT.sensors,
            acmm: {
              available: true,
              level: 4,
              level_name: "Assisted",
              criteria_met: 80,
              criteria_total: 99,
              capped: true,
              failing_gates: [
                {
                  name: "acmm:human-touch-ratio",
                  description: "Human-touch ratio must be below 50% to reach level 5",
                  value: 0.62,
                  threshold: 0.5,
                  direction: "below",
                },
              ],
            },
          },
        }),
      });
      renderPage();
      await waitFor(() => {
        expect(
          screen.getByText("Human-touch ratio must be below 50% to reach level 5")
        ).toBeInTheDocument();
        expect(screen.queryByText("acmm:human-touch-ratio")).not.toBeInTheDocument();
      });
    });

    it("does not render the blocking-gate alert when not capped", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...MOCK_REPORT, generated_at: isoHoursAgo(1) }),
      });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("ACMM Maturity")).toBeInTheDocument();
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  describe("stale-data banner", () => {
    it("hides the banner when generated_at is 47h59m old", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...MOCK_REPORT, generated_at: isoHoursAgo(47 + 59 / 60) }),
      });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("AI Health Dashboard")).toBeInTheDocument();
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("shows the banner when generated_at is 48h01m old", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...MOCK_REPORT, generated_at: isoHoursAgo(48 + 1 / 60) }),
      });
      renderPage();
      await waitFor(() => {
        expect(screen.getByRole("alert")).toBeInTheDocument();
      });
    });

    it("still renders the As of line when the banner is showing", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...MOCK_REPORT, generated_at: isoHoursAgo(72) }),
      });
      renderPage();
      await waitFor(() => {
        expect(screen.getByRole("alert")).toBeInTheDocument();
        expect(screen.getByText(/As of/)).toBeInTheDocument();
      });
    });
  });

  describe("Review Burden panel (#5530)", () => {
    // The whole point of the panel: review-burden numbers were collected into
    // a file nobody read. A panel that silently renders nothing when the
    // sensor is missing would reproduce that, so both branches are asserted.
    const withReviewBurden = {
      ...MOCK_REPORT,
      sensors: {
        ...MOCK_REPORT.sensors,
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
    };

    it("renders reviewers, reviews, and the rubber-stamp ratio when available", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => withReviewBurden });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Review Burden")).toBeInTheDocument();
      });
      const panel = within(screen.getByTestId("review-burden-panel"));
      expect(panel.getByText("Reviewers")).toBeInTheDocument();
      expect(panel.getByText("3")).toBeInTheDocument();
      expect(panel.getByText("Reviews")).toBeInTheDocument();
      expect(panel.getByText("11")).toBeInTheDocument();
      expect(panel.getByText("Rubber-Stamped")).toBeInTheDocument();
      expect(panel.getByText("9.0%")).toBeInTheDocument();
      expect(panel.getByText("73")).toBeInTheDocument();
      expect(panel.getByText("7-day window")).toBeInTheDocument();
    });

    // #5619. Measured 2026-09-21: all 100 most-recently-closed PRs carry zero
    // GitHub review submissions, confirmed independently against
    // `GET /repos/.../pulls/{n}/reviews`. The rubber-stamp ratio is therefore
    // undefined, not 0% — rendering "0.0%" reads as a clean bill of health for
    // a repo that has no formal review stage to be clean about.
    const structuralZero = {
      ...MOCK_REPORT,
      sensors: {
        ...MOCK_REPORT.sensors,
        reviewBurden: {
          available: true,
          collected_at: "2026-09-21T01:23:00.924Z",
          window_days: 7,
          total_closed_prs: 100,
          total_reviewers: 0,
          total_reviews: 0,
          overall_rubber_stamp_ratio: 0,
          overall_approvals: 0,
          overall_rubber_stamps: 0,
          review_coverage: "no-formal-review-stage",
          no_formal_review_stage: true,
        },
      },
    };

    it("does not render a 0% rubber-stamp ratio when there is no formal review stage", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => structuralZero });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Review Burden")).toBeInTheDocument();
      });
      const panel = within(screen.getByTestId("review-burden-panel"));
      expect(panel.queryByText("0.0%")).not.toBeInTheDocument();
      expect(panel.getByTestId("review-burden-no-formal-stage")).toBeInTheDocument();
    });

    it("states the structural zero instead of implying reviewers are keeping up", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => structuralZero });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Review Burden")).toBeInTheDocument();
      });
      const note = within(screen.getByTestId("review-burden-panel")).getByTestId(
        "review-burden-no-formal-stage"
      );
      expect(note).toHaveTextContent(/no formal review stage/i);
      expect(note).toHaveTextContent(/100/);
      // Still reports the honest sample size it is based on.
      expect(
        within(screen.getByTestId("review-burden-panel")).getByText("100")
      ).toBeInTheDocument();
    });

    it("does not claim a structural zero when the collector never classified one", async () => {
      const unclassified = {
        ...structuralZero,
        sensors: {
          ...structuralZero.sensors,
          reviewBurden: {
            ...structuralZero.sensors.reviewBurden,
            review_coverage: "unknown",
            no_formal_review_stage: false,
          },
        },
      };
      mockFetch.mockResolvedValue({ ok: true, json: async () => unclassified });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Review Burden")).toBeInTheDocument();
      });
      expect(
        within(screen.getByTestId("review-burden-panel")).queryByTestId(
          "review-burden-no-formal-stage"
        )
      ).not.toBeInTheDocument();
    });

    it("says Unavailable rather than rendering nothing when the sensor is missing", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => NEW_SCHEMA_REPORT });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Review Burden")).toBeInTheDocument();
      });
      expect(screen.getByTestId("review-burden-panel")).toHaveTextContent("Unavailable");
      expect(
        within(screen.getByTestId("review-burden-panel")).queryByText("Reviews")
      ).not.toBeInTheDocument();
    });
  });

  describe("Production Health panel (#9527)", () => {
    const withProductionHealth = {
      ...MOCK_REPORT,
      sensors: {
        ...MOCK_REPORT.sensors,
        productionHealth: {
          available: true,
          collected_at: "2026-11-24T06:00:00.000Z",
          endpoints: [
            { name: "api-health", status: "healthy", http_code: 200, latency_ms: 120 },
            { name: "marketing-site", status: "down", http_code: 503, latency_ms: null },
          ],
        },
      },
    };

    it("renders each endpoint's name, status and last-checked time when available", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => withProductionHealth });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Production Health")).toBeInTheDocument();
      });
      const panel = within(screen.getByTestId("production-health-panel"));
      expect(panel.getByText("api-health")).toBeInTheDocument();
      expect(panel.getByText("marketing-site")).toBeInTheDocument();
      expect(panel.getByText("healthy")).toBeInTheDocument();
      expect(panel.getByText("down")).toBeInTheDocument();
      expect(panel.getByText(/Last checked/)).toBeInTheDocument();
    });

    it("degrades to an Unavailable row when the sensor is missing", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Production Health")).toBeInTheDocument();
      });
      const panel = within(screen.getByTestId("production-health-panel"));
      expect(panel.getByText("Unavailable")).toBeInTheDocument();
    });
  });

  describe("Lighthouse panel (#9656)", () => {
    const withLighthouse = (lighthouse: unknown) => ({
      ...MOCK_REPORT,
      sensors: { ...MOCK_REPORT.sensors, lighthouse },
    });

    async function renderPanel(lighthouse: unknown) {
      mockFetch.mockResolvedValue({ ok: true, json: async () => withLighthouse(lighthouse) });
      renderPage();
      return within(await screen.findByTestId("lighthouse-panel"));
    }

    it("lists every measured route with its four scores in a named table", async () => {
      const panel = await renderPanel(REAL_LIGHTHOUSE_SENSOR);
      const group = within(panel.getByRole("group", { name: /Lighthouse scores by route/ }));
      expect(
        within(group.getByRole("table"))
          .getAllByRole("columnheader")
          .map((th) => th.textContent)
      ).toEqual(["Route", "Performance", "Accessibility", "Best practices", "SEO"]);

      const rows = group.getAllByRole("row").slice(1);
      expect(rows).toHaveLength(7);
      const home = within(group.getByText("/index.html").closest("tr")!);
      expect(home.getAllByRole("cell").map((td) => td.textContent)).toEqual([
        "/index.html",
        "90",
        "100",
        "100",
        "100",
      ]);
    });

    it("states the collection date, in UTC, and makes no trend claim", async () => {
      const panel = await renderPanel(REAL_LIGHTHOUSE_SENSOR);
      expect(panel.getByText(/collected November 23, 2026/)).toBeInTheDocument();
      expect(panel.queryByText(/since|previous|trend|change/i)).not.toBeInTheDocument();
    });

    describe("change since the previous collection (#10350)", () => {
      const surfaces = [
        { url: "/a.html", scores: { performance: 0.9, a11y: 1 }, last_audit: "2026-11-23" },
        { url: "/b.html", scores: { performance: 0.99 }, last_audit: "2026-11-23" },
        { url: "/new.html", scores: { performance: 0.8 }, last_audit: "2026-11-23" },
      ];

      it("says each change in words and signed points, naming the previous date", async () => {
        const panel = await renderPanel({
          available: true,
          surfaces,
          previous: {
            collected_on: "2026-11-16",
            surfaces: [
              { url: "/a.html", scores: { performance: 0.99, a11y: 1 } },
              { url: "/b.html", scores: { performance: 0.9 } },
              { url: "/gone.html", scores: { performance: 0.5 } },
            ],
          },
        });
        expect(panel.getByText(/Change since November 16, 2026/)).toBeInTheDocument();
        expect(panel.getByText("/a.html Performance: down 9 (−9)")).toBeInTheDocument();
        expect(panel.getByText("/b.html Performance: up 9 (+9)")).toBeInTheDocument();
        expect(panel.queryByText(/a11y|Accessibility: /i)).not.toBeInTheDocument();
        expect(panel.getByText(/No earlier score for: \/new\.html/)).toBeInTheDocument();
        expect(panel.getByText(/No longer measured: \/gone\.html/)).toBeInTheDocument();
      });

      it("says nothing moved when every matched score is unchanged", async () => {
        const panel = await renderPanel({
          available: true,
          surfaces: [surfaces[0]],
          previous: {
            collected_on: "2026-11-16",
            surfaces: [{ url: "/a.html", scores: { performance: 0.9, a11y: 1 } }],
          },
        });
        expect(panel.getByText(/No score changed since November 16, 2026/)).toBeInTheDocument();
      });

      describe("scores that could not be compared (#10359)", () => {
        it("names a newly scored category instead of folding it into 'no score changed'", async () => {
          const panel = await renderPanel({
            available: true,
            surfaces: [{ url: "/a.html", scores: { performance: 0.9, seo: 0.63 } }],
            previous: {
              collected_on: "2026-11-16",
              surfaces: [{ url: "/a.html", scores: { performance: 0.9 } }],
            },
          });
          expect(
            panel.getByText("No compared score changed since November 16, 2026.")
          ).toBeInTheDocument();
          expect(panel.getByText("Newly scored: /a.html SEO 63.")).toBeInTheDocument();
          expect(panel.queryByText(/No score changed/)).not.toBeInTheDocument();
        });

        it("says no score could be compared when no route matches", async () => {
          const panel = await renderPanel({
            available: true,
            surfaces: [{ url: "/new.html", scores: { performance: 0.8 } }],
            previous: {
              collected_on: "2026-11-16",
              surfaces: [{ url: "/gone.html", scores: { performance: 0.5 } }],
            },
          });
          expect(
            panel.getByText(
              "No score could be compared with the collection from November 16, 2026."
            )
          ).toBeInTheDocument();
          expect(panel.queryByText(/No (compared )?score changed/)).not.toBeInTheDocument();
          expect(panel.getByText(/No earlier score for: \/new\.html/)).toBeInTheDocument();
          expect(panel.getByText(/No longer measured: \/gone\.html/)).toBeInTheDocument();
        });

        it("says no score could be compared when a matched route shares no scored category", async () => {
          const panel = await renderPanel({
            available: true,
            surfaces: [{ url: "/a.html", scores: { seo: 0.63 } }],
            previous: {
              collected_on: "2026-11-16",
              surfaces: [{ url: "/a.html", scores: { performance: 0.9 } }],
            },
          });
          expect(
            panel.getByText(
              "No score could be compared with the collection from November 16, 2026."
            )
          ).toBeInTheDocument();
          expect(panel.getByText("Newly scored: /a.html SEO 63.")).toBeInTheDocument();
          expect(panel.queryByText(/No (compared )?score changed/)).not.toBeInTheDocument();
        });

        it("names a category that lost its score instead of folding it into 'no score changed'", async () => {
          const panel = await renderPanel({
            available: true,
            surfaces: [{ url: "/a.html", scores: { performance: 0.9 } }],
            previous: {
              collected_on: "2026-11-16",
              surfaces: [{ url: "/a.html", scores: { performance: 0.9, seo: 0.63 } }],
            },
          });
          expect(
            panel.getByText("No compared score changed since November 16, 2026.")
          ).toBeInTheDocument();
          expect(panel.getByText("No longer scored: /a.html SEO (was 63).")).toBeInTheDocument();
          expect(panel.queryByText(/No score changed/)).not.toBeInTheDocument();
          expect(panel.queryByText(/Newly scored/)).not.toBeInTheDocument();
        });

        it("names both a newly scored and a no longer scored category on one route", async () => {
          const panel = await renderPanel({
            available: true,
            surfaces: [{ url: "/a.html", scores: { performance: 0.9, a11y: 1 } }],
            previous: {
              collected_on: "2026-11-16",
              surfaces: [{ url: "/a.html", scores: { performance: 0.9, seo: 0.63 } }],
            },
          });
          expect(
            panel.getByText("No compared score changed since November 16, 2026.")
          ).toBeInTheDocument();
          expect(panel.getByText("Newly scored: /a.html Accessibility 100.")).toBeInTheDocument();
          expect(panel.getByText("No longer scored: /a.html SEO (was 63).")).toBeInTheDocument();
        });

        it("says no score could be compared when a matched route only lost categories", async () => {
          const panel = await renderPanel({
            available: true,
            surfaces: [
              { url: "/a.html", scores: {} },
              { url: "/b.html", scores: { seo: 1 } },
            ],
            previous: {
              collected_on: "2026-11-16",
              surfaces: [{ url: "/a.html", scores: { performance: 0.9, seo: 0.63 } }],
            },
          });
          expect(
            panel.getByText(
              "No score could be compared with the collection from November 16, 2026."
            )
          ).toBeInTheDocument();
          expect(
            panel.getByText("No longer scored: /a.html Performance (was 90), /a.html SEO (was 63).")
          ).toBeInTheDocument();
          expect(panel.queryByText(/No (compared )?score changed/)).not.toBeInTheDocument();
        });

        it("falls back to 'the previous collection' when the previous date is not a date", async () => {
          const panel = await renderPanel({
            available: true,
            surfaces: [{ url: "/a.html", scores: { performance: 0.9 } }],
            previous: {
              collected_on: "not-a-date",
              surfaces: [{ url: "/a.html", scores: { performance: 0.9 } }],
            },
          });
          expect(
            panel.getByText("No score changed since the previous collection.")
          ).toBeInTheDocument();
        });
      });
    });

    it("shows a low score as low: the number, a text band, and a count of affected routes", async () => {
      const panel = await renderPanel(REAL_LIGHTHOUSE_SENSOR);
      const acmm = within(panel.getByText("/acmm.html").closest("tr")!);
      const seo = acmm.getAllByRole("cell")[4]!;
      expect(seo).toHaveTextContent("63");
      expect(seo).not.toHaveTextContent("0.6");
      expect(within(seo).getByText("Needs improvement")).toHaveAttribute("data-variant", "warning");
      expect(panel.getAllByText("Needs improvement")).toHaveLength(4);
      // Named outside the table, so a narrow screen shows them without scrolling to the column.
      expect(
        panel.getByText(
          "SEO is below 90 on 4 of 7 routes: /acmm.html, /ai-health.html, /metrics.html, /shipped.html."
        )
      ).toBeInTheDocument();
    });

    it("labels a score under 50 as Poor and an unscored category as Not measured", async () => {
      const panel = await renderPanel({
        available: true,
        surfaces: [{ url: "/index.html", scores: { performance: 0.42 }, last_audit: "2026-11-16" }],
      });
      const cells = within(panel.getByText("/index.html").closest("tr")!).getAllByRole("cell");
      expect(cells[1]).toHaveTextContent("42");
      expect(within(cells[1]!).getByText("Poor")).toHaveAttribute("data-variant", "error");
      expect(cells[4]).toHaveTextContent("Not measured");
      expect(cells[4]).not.toHaveTextContent("0");
    });

    it("says every score is 90 or above only when that is true", async () => {
      const panel = await renderPanel({
        available: true,
        surfaces: [
          {
            url: "/index.html",
            scores: { performance: 0.95, a11y: 1, "best-practices": 1, seo: 1 },
            last_audit: "2026-11-23",
          },
        ],
      });
      expect(panel.getByText("Every score is 90 or above.")).toBeInTheDocument();
    });

    it("says Unavailable and why, with no table and no zeros, when the sensor has no data", async () => {
      const panel = await renderPanel({ available: false, reason: "summary_missing" });
      expect(panel.getByText("Unavailable")).toBeInTheDocument();
      expect(
        panel.getByText(
          "Needs a summary row from the weekly Lighthouse workflow; this report found none."
        )
      ).toBeInTheDocument();
      expect(panel.queryByRole("table")).not.toBeInTheDocument();
      expect(panel.queryByText("0")).not.toBeInTheDocument();
    });

    it("shows the sensor's own note when that is the only reason given", async () => {
      const panel = await renderPanel({ available: false, note: "needs first run" });
      expect(panel.getByText("Unavailable")).toBeInTheDocument();
      expect(panel.getByText("needs first run")).toBeInTheDocument();
    });

    it("still draws the table when the collection date is not a date", async () => {
      const panel = await renderPanel({
        available: true,
        surfaces: [{ url: "/index.html", scores: { seo: 1 }, last_audit: "n/a" }],
      });
      expect(panel.getByRole("table")).toBeInTheDocument();
      expect(panel.getByText("/index.html")).toBeInTheDocument();
    });

    it("says no routes were reported rather than drawing an empty table", async () => {
      const panel = await renderPanel({ available: true, surfaces: [] });
      expect(panel.getByText("No routes reported.")).toBeInTheDocument();
      expect(panel.queryByRole("table")).not.toBeInTheDocument();
    });
  });

  describe("PR Categories panel (#5902)", () => {
    const withCategories = {
      ...MOCK_REPORT,
      sensors: {
        ...MOCK_REPORT.sensors,
        prCategoryMetrics: {
          available: true,
          total_prs: 20,
          total_merged: 17,
          total_closed_without_merge: 3,
          by_category: {
            dependencies: { merged: 8, closed_without_merge: 2, acceptance_rate: 0.8 },
            audit: { merged: 0, closed_without_merge: 1, acceptance_rate: 0 },
            "future:unknown-key": { merged: 9, closed_without_merge: 0, acceptance_rate: 1 },
          },
        },
      },
    };

    async function renderWith(report: unknown) {
      mockFetch.mockResolvedValue({ ok: true, json: async () => report });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("PR Categories")).toBeInTheDocument();
      });
      return within(screen.getByRole("region", { name: "PR categories" }));
    }

    it("renders every category from the data with rate and merged/total counts", async () => {
      const panel = await renderWith(withCategories);
      expect(panel.getByText("dependencies")).toBeInTheDocument();
      expect(panel.getByText("80.0%")).toBeInTheDocument();
      expect(panel.getByText("8/10 merged")).toBeInTheDocument();
      expect(panel.getByText("future:unknown-key")).toBeInTheDocument();
      expect(panel.getByText("100.0%")).toBeInTheDocument();
    });

    it("labels low-sample categories instead of showing a bare percentage", async () => {
      const panel = await renderWith(withCategories);
      expect(panel.getByTestId("pr-category-low-sample-audit")).toHaveTextContent(
        "n=1, too few to trust"
      );
      expect(panel.queryByText("0.0%")).not.toBeInTheDocument();
    });

    it("exposes categories as a semantic list with one listitem per category", async () => {
      const panel = await renderWith(withCategories);
      const list = panel.getByRole("list", { name: "PR categories" });
      expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    });

    it("says Unavailable when the sensor is missing", async () => {
      const panel = await renderWith(NEW_SCHEMA_REPORT);
      expect(panel.getByText("Unavailable")).toBeInTheDocument();
    });

    it("says no categories reported when available but empty", async () => {
      const panel = await renderWith({
        ...MOCK_REPORT,
        sensors: {
          ...MOCK_REPORT.sensors,
          prCategoryMetrics: { available: true, by_category: {} },
        },
      });
      expect(panel.getByText("No categorized PRs reported.")).toBeInTheDocument();
    });
  });

  // #5443: the page's whole stated purpose is honesty about self-improvement,
  // which a point-in-time snapshot cannot demonstrate. Both trends come from
  // one extra payload, fetched the same way the snapshot panels already are.
  describe("trend panels", () => {
    // Matches scripts/generate-health-trends.mjs's output.
    const MOCK_TRENDS = {
      generated_at: "2026-09-20T12:00:00.000Z",
      window_days: 60,
      acmmLevel: {
        label: "ACMM maturity level",
        source: ".claude/acmm/state.json",
        points: [
          { date: "2026-09-18", value: 4, note: null },
          { date: "2026-09-19", value: 5, note: null },
          { date: "2026-09-20", value: 5, note: null },
        ],
      },
      queueEfficiency: {
        label: "Queue efficiency composite",
        source: "metrics/process-metrics.jsonl",
        points: [
          { date: "2026-09-13", value: 0.923, note: null },
          { date: "2026-09-15", value: null, note: "query_error" },
          { date: "2026-09-16", value: 0.911, note: null },
        ],
      },
      mutationScore: {
        label: "Mutation score (pilot scope, %)",
        source: "metrics/mutation-score.jsonl",
        points: [
          { date: "2026-11-09", value: 98.5, note: null },
          { date: "2026-11-10", value: 99.07, note: null },
        ],
      },
    };

    /** Routes each URL to its own payload, or to a rejection. */
    function mockByUrl(responses: Record<string, unknown>) {
      mockFetch.mockImplementation((url: string) => {
        const payload = responses[url];
        if (payload instanceof Error) return Promise.reject(payload);
        return Promise.resolve({ ok: true, json: async () => payload });
      });
    }

    it("fetches /ai-health-trends.json alongside the sensor report", async () => {
      mockByUrl({ "/sensor-report.json": MOCK_REPORT, "/ai-health-trends.json": MOCK_TRENDS });
      renderPage();

      await waitFor(() =>
        expect(mockFetch).toHaveBeenCalledWith(
          "/ai-health-trends.json",
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        )
      );
    });

    it("charts the ACMM level history and states it in text", async () => {
      mockByUrl({ "/sensor-report.json": MOCK_REPORT, "/ai-health-trends.json": MOCK_TRENDS });
      renderPage();

      const panel = await screen.findByTestId("acmm-level-trend");
      expect(panel).toHaveTextContent(
        "ACMM maturity level over 3 days: 4 on 2026-09-18 to 5 on 2026-09-20. " +
          "3 days measured, 0 days with no measurement."
      );
      expect(panel.querySelectorAll('[data-testid="trend-dot"]')).toHaveLength(3);
    });

    it("charts the queueEfficiency composite and surfaces its real gap", async () => {
      mockByUrl({ "/sensor-report.json": MOCK_REPORT, "/ai-health-trends.json": MOCK_TRENDS });
      renderPage();

      const panel = await screen.findByTestId("queue-efficiency-trend");
      expect(panel).toHaveTextContent("2 days with no measurement");
      expect(panel.querySelectorAll('[data-testid="trend-gap"]')).toHaveLength(2);
      expect(
        within(panel).getByRole("cell", { name: "No data (query_error)" })
      ).toBeInTheDocument();
    });

    it("charts the mutation-score history and states it in text", async () => {
      mockByUrl({ "/sensor-report.json": MOCK_REPORT, "/ai-health-trends.json": MOCK_TRENDS });
      renderPage();

      const panel = await screen.findByTestId("mutation-score-trend");
      expect(panel).toHaveTextContent(
        "Mutation score (pilot scope, %) over 2 days: 98.5% on 2026-11-09 to 99.1% on 2026-11-10."
      );
    });

    it("still charts the history when today's snapshot reading is unavailable", async () => {
      // A failed collection today says nothing about the trailing window, so
      // hiding the trend behind the snapshot's availability would hide the
      // history the panel exists to show.
      mockByUrl({
        "/sensor-report.json": {
          ...MOCK_REPORT,
          sensors: { ...MOCK_REPORT.sensors, queueEfficiency: { available: false } },
        },
        "/ai-health-trends.json": MOCK_TRENDS,
      });
      renderPage();

      const panel = await screen.findByTestId("queue-efficiency-trend");
      expect(panel).toHaveTextContent("2 days measured, 2 days with no measurement");
    });

    it("says the trend history is unavailable rather than showing an empty chart", async () => {
      mockByUrl({
        "/sensor-report.json": MOCK_REPORT,
        "/ai-health-trends.json": new Error("Network error"),
      });
      renderPage();

      await waitFor(() =>
        expect(screen.getAllByText("Trend history unavailable.")).toHaveLength(3)
      );
      // The snapshot panels still render behind the missing trends.
      expect(screen.getByText("Key Metrics")).toBeInTheDocument();
      expect(screen.queryByTestId("acmm-level-trend")).not.toBeInTheDocument();
    });
  });
});
