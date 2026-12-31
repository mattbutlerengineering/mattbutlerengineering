/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { AiHealthPage } from "./AiHealthPage.js";

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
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
    regressionRow: "regressionRow",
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
    ciHealth: { available: true, pass_rate_pct: 95, passed: 19, failed: 1, completed: 28 },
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

  // #15571: `completed` also counts skipped and cancelled runs, which the rate leaves out.
  it("shows the passed and failed runs the CI rate is worked out from", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    expect(await screen.findByText("19 passed, 1 failed")).toBeInTheDocument();
    expect(screen.queryByText(/28/)).not.toBeInTheDocument();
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
    // Scoped to the status list: the Sentry panel states its own reason too (#11515).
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

  it("describes only the refresh cadence of panels shown on this page (#12880)", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_REPORT });
    renderPage();
    const note = await screen.findByTestId("ai-health-freshness-note");
    expect(note).toHaveTextContent(/sensor panels refresh with each report/i);
    expect(note).toHaveTextContent(/weekly count with its own date/i);
    expect(note).not.toHaveTextContent(/Review Coverage/i);
    expect(note).not.toHaveTextContent(/SDLC Speed/i);
    expect(note).not.toHaveTextContent(/Eval Pass Rate/i);
    expect(note).not.toHaveTextContent(/Review Burden/i);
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
    // Its values are a full line of text, so only these rows stack when narrow (#14620).
    expect(document.querySelectorAll(".regressionRow")).toHaveLength(1);
  });

  it("shows each regression's values next to its name (#14078)", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...NEW_SCHEMA_REPORT,
        regressions: [{ ...NEW_SCHEMA_REPORT.regressions[0], severity: "warning" }],
      }),
    });
    renderPage();
    expect(
      await screen.findByText("Now 72, was 89, change −17, warning severity")
    ).toBeInTheDocument();
    expect(screen.getByText("CI health · Pass rate pct")).toBeInTheDocument();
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

    it("agent cost row and Cost / Issue card agree when coverage is 0 (#12037, #14123)", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...MOCK_REPORT,
          sensors: {
            ...MOCK_REPORT.sensors,
            agentCost: { available: true, spend_7d_usd: 0, queue: { cost_7d_usd: null } },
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
      expect(await screen.findByText("No PR cost rows recorded yet")).toBeInTheDocument();
      const row = screen.getByText("Agent cost").closest(".sensorRow");
      expect(row).not.toBeNull();
      expect(row).toHaveTextContent(
        "No dollar cost recorded this window (queue workers record tokens without dollar cost; local agent runs write spend separately)."
      );
      expect(row).not.toHaveTextContent("#5627");
      expect(row).toHaveTextContent("Available");
      expect(row).not.toHaveTextContent("Unavailable");
    });

    it("surfaces a reason for Claude Code usage cost when unavailable without one (#13094)", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...MOCK_REPORT,
          sensors: {
            ...MOCK_REPORT.sensors,
            ccusageCost: { available: false },
          },
        }),
      });
      renderPage();
      const row = (await screen.findByText("Claude Code usage cost")).closest(".sensorRow");
      expect(row).not.toBeNull();
      expect(row).toHaveTextContent("Unavailable");
      expect(row).toHaveTextContent(
        "Needs local Claude Code session logs via ccusage; scheduled CI runs do not have them."
      );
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

    it("says Cost / Issue has no PR cost rows recorded yet when cost coverage is 0 (#9814, #13094)", async () => {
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
      expect(within(costCard).getByText("No PR cost rows recorded yet")).toBeInTheDocument();
      expect(within(costCard).queryByText(/#5627/)).not.toBeInTheDocument();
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
    it("hides the banner and keeps the Live subtitle when generated_at is 25h59m old", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...MOCK_REPORT, generated_at: isoHoursAgo(25 + 59 / 60) }),
      });
      renderPage();
      await waitFor(() => {
        expect(
          screen.getByText(
            "Live metrics for the AI agent system — sensors, CI, PRs, and issue pipeline"
          )
        ).toBeInTheDocument();
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("shows the banner and drops Live from the subtitle when generated_at is 26h01m old", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...MOCK_REPORT, generated_at: isoHoursAgo(26 + 1 / 60) }),
      });
      renderPage();
      await waitFor(() => {
        expect(screen.getByRole("alert")).toBeInTheDocument();
      });
      expect(
        screen.getByText(
          "This report is more than a day old and may not reflect the current system state."
        )
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Snapshot metrics for the AI agent system — sensors, CI, PRs, and issue pipeline"
        )
      ).toBeInTheDocument();
      expect(screen.queryByText(/Live metrics for the AI agent system/)).not.toBeInTheDocument();
    });

    it.each([27, 47])(
      "drops Live from the subtitle and shows the warning alert when generated_at is %ih old",
      async (hoursAgo) => {
        mockFetch.mockResolvedValue({
          ok: true,
          json: async () => ({ ...MOCK_REPORT, generated_at: isoHoursAgo(hoursAgo) }),
        });
        renderPage();
        await waitFor(() => {
          expect(screen.getByRole("alert")).toBeInTheDocument();
        });
        expect(
          screen.getByText(
            "Snapshot metrics for the AI agent system — sensors, CI, PRs, and issue pipeline"
          )
        ).toBeInTheDocument();
        expect(screen.queryByText(/Live metrics for the AI agent system/)).not.toBeInTheDocument();
        expect(
          screen.getByText(
            "This report is more than a day old and may not reflect the current system state."
          )
        ).toBeInTheDocument();
      }
    );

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

    it("does not render a 0% rubber-stamp ratio when nothing was approved (#14085)", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...structuralZero,
          sensors: {
            ...structuralZero.sensors,
            reviewBurden: {
              ...structuralZero.sensors.reviewBurden,
              total_reviewers: 1,
              total_reviews: 4,
              review_coverage: "measured",
              no_formal_review_stage: false,
            },
          },
        }),
      });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Review Burden")).toBeInTheDocument();
      });
      const panel = within(screen.getByTestId("review-burden-panel"));
      expect(panel.getByText("4")).toBeInTheDocument();
      expect(panel.queryByText("0.0%")).not.toBeInTheDocument();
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

  describe("Sentry errors panel (#11515)", () => {
    const withSentry = (sentryErrors: unknown) => ({
      ...MOCK_REPORT,
      sensors: { ...MOCK_REPORT.sensors, sentryErrors },
    });

    async function renderPanel(sentryErrors: unknown) {
      mockFetch.mockResolvedValue({ ok: true, json: async () => withSentry(sentryErrors) });
      renderPage();
      return within(await screen.findByTestId("sentry-errors-panel"));
    }

    const collection = {
      available: true,
      collected_at: "2026-12-09T13:30:00.000Z",
      window_days: 7,
      projects: [
        { project: "agent-api", errors: 0 },
        { project: "users-api", errors: 42 },
      ],
    };

    it("replaces the Lighthouse panel", async () => {
      await renderPanel(collection);
      expect(screen.getByRole("heading", { name: "Sentry Errors" })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Lighthouse" })).not.toBeInTheDocument();
      expect(screen.queryByTestId("lighthouse-panel")).not.toBeInTheDocument();
    });

    it("lists every project with its error count in a named table", async () => {
      const panel = await renderPanel(collection);
      const group = within(panel.getByRole("group", { name: /Sentry error events by project/ }));
      expect(group.getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
        "Project",
        "Errors",
        "Since last collection",
      ]);
      const row = within(group.getByText("users-api").closest("tr")!);
      expect(row.getAllByRole("cell").map((td) => td.textContent)).toEqual([
        "users-api",
        "42",
        "No earlier count",
      ]);
    });

    it("states the window and the collection date in UTC", async () => {
      const panel = await renderPanel(collection);
      expect(panel.getByText(/in the last 7 days, collected December 9, 2026/)).toBeInTheDocument();
      expect(
        panel.getByText("42 error events across 2 projects in the last 7 days.")
      ).toBeInTheDocument();
    });

    it("says no error events, not a bare zero, when every project is clean", async () => {
      const panel = await renderPanel({
        ...collection,
        projects: [{ project: "agent-api", errors: 0 }],
      });
      expect(panel.getByText("No error events in the last 7 days.")).toBeInTheDocument();
    });

    it("says each change in words and a signed number", async () => {
      const panel = await renderPanel({
        ...collection,
        previous: {
          collected_at: "2026-12-08T13:30:00.000Z",
          projects: [
            { project: "agent-api", errors: 0 },
            { project: "users-api", errors: 50 },
          ],
        },
      });
      expect(panel.getByText("No change")).toBeInTheDocument();
      expect(panel.getByText("Down 8 (−8)")).toBeInTheDocument();
    });

    it("says Unavailable and why, with no table and no zeros, when the sensor has no data", async () => {
      const panel = await renderPanel({ available: false, reason: "summary_missing" });
      expect(panel.getByText("Unavailable")).toBeInTheDocument();
      expect(
        panel.getByText(
          "Needs a row from the daily Sentry error counts workflow; this report found none."
        )
      ).toBeInTheDocument();
      expect(panel.queryByRole("table")).not.toBeInTheDocument();
      expect(panel.queryByText("0")).not.toBeInTheDocument();
    });

    it("says no projects reported when the sensor is available but lists none", async () => {
      const panel = await renderPanel({ ...collection, projects: [] });
      expect(panel.getByText("No projects reported.")).toBeInTheDocument();
    });

    it("still draws the table when the collection time is not a date", async () => {
      const panel = await renderPanel({ ...collection, collected_at: "n/a" });
      expect(panel.getByRole("table")).toBeInTheDocument();
      expect(panel.queryByText(/collected/)).not.toBeInTheDocument();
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

    it("says which days the counts cover (#15572)", async () => {
      const { sensors } = withCategories;
      const panel = await renderWith({
        ...withCategories,
        sensors: {
          ...sensors,
          prCategoryMetrics: { ...sensors.prCategoryMetrics, window_days: 7 },
        },
      });
      expect(panel.getByText("7-day window")).toBeInTheDocument();
    });

    it("says so when the whole window couldn't be read (#15572)", async () => {
      const panel = await renderWith({
        ...MOCK_REPORT,
        sensors: {
          ...MOCK_REPORT.sensors,
          prCategoryMetrics: { available: false, partial: true, window_days: 7 },
        },
      });
      expect(
        panel.getByText("Not every PR in the 7-day window could be read, so no counts are shown.")
      ).toBeInTheDocument();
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
        source: "metrics/mutation-score.jsonl",
        services: [
          {
            label: "reservations",
            points: [
              { date: "2026-12-15", value: 93.8, note: null },
              { date: "2026-12-21", value: 89.35, note: null },
            ],
          },
          {
            label: "users",
            points: [
              { date: "2026-12-15", value: 98.21, note: null },
              { date: "2026-12-21", value: 98.21, note: null },
            ],
          },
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
        "reservations: 89.4% on 2026-12-21, down from 93.8% on 2026-12-15."
      );
      expect(panel).toHaveTextContent("users: 98.2% on 2026-12-21, unchanged since 2026-12-15.");
      expect(panel).not.toHaveTextContent(/pilot scope/);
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

  describe("card and chart agree (#12043)", () => {
    it("shows the same composite on the card and on the chart's last point", async () => {
      const report = {
        ...MOCK_REPORT,
        generated_at: "2026-12-13T19:05:27.236Z",
        sensors: {
          ...MOCK_REPORT.sensors,
          queueEfficiency: { ...MOCK_REPORT.sensors.queueEfficiency, composite: 0.893 },
        },
      };
      const trends = {
        generated_at: "2026-12-13T19:05:27.236Z",
        window_days: 60,
        queueEfficiency: {
          label: "Queue efficiency composite",
          points: [
            { date: "2026-12-12", value: 0.891, note: null },
            { date: "2026-12-13", value: 0.906, note: null },
          ],
        },
      };
      mockFetch.mockImplementation(async (url: string) => ({
        ok: true,
        json: async () => (String(url).includes("ai-health-trends") ? trends : report),
      }));
      renderPage();

      const chart = await screen.findByTestId("queue-efficiency-trend");
      const lastRow = within(chart).getAllByRole("row").at(-1) as HTMLElement;
      expect(within(lastRow).getByText("0.89")).toBeInTheDocument();
      expect(within(lastRow).queryByText("0.91")).not.toBeInTheDocument();
      expect(screen.getAllByText("0.89").length).toBeGreaterThan(1);
    });
  });
});
