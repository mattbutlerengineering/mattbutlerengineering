/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { MetricsPage } from "./MetricsPage.js";
import { formatDate } from "../utils/formatters.js";

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Card: ({ children, className }: any) => <div className={className}>{children}</div>,
  Badge: ({ children, variant }: any) => <span data-variant={variant}>{children}</span>,
  Heading: ({ children }: any) => <h2>{children}</h2>,
  Text: ({ children, className, role }: any) => (
    <span className={className} role={role}>
      {children}
    </span>
  ),
  Button: ({ children, onClick, "aria-expanded": expanded }: any) => (
    <button type="button" onClick={onClick} aria-expanded={expanded}>
      {children}
    </button>
  ),
  Spinner: ({ size }: any) => <div data-testid="spinner" data-size={size} />,
  Banner: ({ children, variant, className }: any) => (
    <div role="alert" data-variant={variant} className={className}>
      {children}
    </div>
  ),
}));

vi.mock("./MetricsPage.module.css", () => ({
  default: {
    container: "container",
    header: "header",
    subtitle: "subtitle",
    meta: "meta",
    error: "error",
    loading: "loading",
    section: "section",
    levelCard: "levelCard",
    levelDisplay: "levelDisplay",
    levelNumber: "levelNumber",
    levelInfo: "levelInfo",
    levelName: "levelName",
    levelRole: "levelRole",
    coverageBar: "coverageBar",
    coverageLabel: "coverageLabel",
    progressTrack: "progressTrack",
    progressFill: "progressFill",
    gateGrid: "gateGrid",
    gateCard: "gateCard",
    gateHeader: "gateHeader",
    gateName: "gateName",
    gateValue: "gateValue",
    statGrid: "statGrid",
    statCard: "statCard",
    statLabel: "statLabel",
    statValue: "statValue",
    historyTable: "historyTable",
    historyHeader: "historyHeader",
    historyRow: "historyRow",
    historyCell: "historyCell",
    historyToggle: "historyToggle",
    levelBreakdown: "levelBreakdown",
    levelRow: "levelRow",
    levelLabel: "levelLabel",
    levelBarTrack: "levelBarTrack",
    levelBarFill: "levelBarFill",
    levelCount: "levelCount",
    jsonLink: "jsonLink",
    staleBanner: "staleBanner",
    changeList: "changeList",
    changeCard: "changeCard",
    changeLink: "changeLink",
    changeMeta: "changeMeta",
    emptyState: "emptyState",
  },
}));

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
      <MetricsPage />
    </Wrapper>
  );
}

const MOCK_METRICS = {
  schema: "acmm-metrics-v1",
  generatedAt: "2026-05-01T10:00:00Z",
  level: 3,
  levelName: "Integrated",
  role: "Tech Lead",
  summary: { detected: 45, total: 60, coverage: 0.75 },
  prerequisites: { met: 8, total: 10 },
  behavioral: {
    ciFlakeRate: 0.02,
    agentPrAcceptanceRate: 0.85,
    agentPrRevertRate: 0.05,
    evalPassRate: 0.9,
    evalMedianScore: 0.88,
  },
  history: [
    { date: "2026-04-01", level: 2, detected: 30, total: 55 },
    { date: "2026-05-01", level: 3, detected: 45, total: 60 },
  ],
  detectedByLevel: { "1": 15, "2": 20, "3": 10 },
  behavioralGates: [
    { level: 2, name: "ci-flake-rate", passed: true, value: 0.02, threshold: 0.1 },
    { level: 3, name: "agent-pr-acceptance", passed: true, value: 0.85, threshold: 0.7 },
    { level: 3, name: "eval-pass-rate", passed: false, value: 0.9, threshold: 0.95 },
  ],
};

const mockMetrics = {
  schema: "acmm-metrics-v1",
  generatedAt: "2026-05-08T12:00:00.000Z",
  level: 4,
  levelName: "L4 — Managed",
  role: "platform-owner",
  summary: { detected: 42, total: 60, coverage: 0.7 },
  prerequisites: { met: 8, total: 10 },
  behavioral: {
    ciFlakeRate: 0.05,
    agentPrAcceptanceRate: 0.85,
    agentPrRevertRate: 0.02,
    evalPassRate: 0.92,
    evalMedianScore: 0.88,
  },
  history: [
    { date: "2026-04-01", level: 3, detected: 30, total: 60 },
    { date: "2026-05-01", level: 4, detected: 42, total: 60 },
  ],
  detectedByLevel: { "1": 10, "2": 12, "3": 12, "4": 8 },
  behavioralGates: [
    { level: 4, name: "ci-flake-rate", passed: true, value: 0.05, threshold: 0.1 },
    { level: 4, name: "pr-acceptance-rate", passed: true, value: 0.85, threshold: 0.7 },
    { level: 4, name: "pr-revert-rate", passed: false, value: 0.15, threshold: 0.05 },
  ],
};

describe("MetricsPage", () => {
  it("throws when rendered outside a QueryClientProvider", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<MetricsPage />)).toThrow(/QueryClient/i);
    consoleError.mockRestore();
  });

  it("renders loading state with spinner", () => {
    mockFetch.mockImplementation(() => new Promise(() => {}));
    renderPage();

    expect(screen.getByText("Quality Metrics")).toBeInTheDocument();
    expect(screen.getByTestId("spinner")).toBeInTheDocument();
  });

  it("renders error state when fetch fails", async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));
    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Error loading metrics/)).toBeInTheDocument();
      expect(screen.getByText(/Network error/)).toBeInTheDocument();
    });
  });

  it("renders error state when response is not ok", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404 });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Error loading metrics:.*404/)).toBeInTheDocument();
    });
  });

  it("renders metrics data on successful fetch", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => MOCK_METRICS,
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Integrated")).toBeInTheDocument();
      expect(screen.getByText("Current Level")).toBeInTheDocument();
      expect(screen.getByText(/Role:.*Tech Lead/)).toBeInTheDocument();
    });
  });

  it("renders behavioral gates with pass/fail badges", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => MOCK_METRICS,
    });
    renderPage();

    await waitFor(() => {
      const passBadges = screen.getAllByText("Pass");
      const failBadges = screen.getAllByText("Fail");
      expect(passBadges.length).toBe(2);
      expect(failBadges.length).toBe(1);
      // #10349: the variant must reach Badge, or Pass and Fail render the same grey.
      for (const badge of passBadges) expect(badge).toHaveAttribute("data-variant", "success");
      for (const badge of failBadges) expect(badge).toHaveAttribute("data-variant", "error");
    });
  });

  it("renders gate names in title case with acronyms upper-cased", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_METRICS });
    const { container } = renderPage();
    await screen.findAllByText("Pass");
    const names = Array.from(container.querySelectorAll(".gateName")).map((n) => n.textContent);
    expect(names).toEqual(["CI Flake Rate", "Agent PR Acceptance", "Eval Pass Rate"]);
  });

  it("renders agent performance stats with formatted percentages", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => MOCK_METRICS,
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("85.0%")).toBeInTheDocument();
      expect(screen.getByText("5.0%")).toBeInTheDocument();
      expect(screen.getByText("2.0%")).toBeInTheDocument();
      expect(screen.getByText("90.0%")).toBeInTheDocument();
    });
  });

  it("renders history entries in reverse chronological order", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => MOCK_METRICS,
    });
    renderPage();

    await waitFor(() => {
      const dateTexts = screen.getAllByText(/2026-0[45]-01/);
      expect(dateTexts.length).toBe(2);
      expect(dateTexts[0]?.textContent).toBe("2026-05-01");
      expect(dateTexts[1]?.textContent).toBe("2026-04-01");
    });
  });

  it("renders criteria by level breakdown", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => MOCK_METRICS,
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Level 1")).toBeInTheDocument();
      expect(screen.getByText("Level 2")).toBeInTheDocument();
      expect(screen.getByText("Level 3")).toBeInTheDocument();
      expect(screen.getByText("15")).toBeInTheDocument();
      expect(screen.getByText("20")).toBeInTheDocument();
      expect(screen.getByText("10")).toBeInTheDocument();
    });
  });

  it("renders loading state initially", () => {
    mockFetch.mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByTestId("spinner")).toBeInTheDocument();
  });

  it("renders error state on fetch failure", async () => {
    mockFetch.mockRejectedValue(new Error("Network failure"));
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/error loading metrics/i)).toBeInTheDocument();
    });
  });

  it("renders error state on non-ok response", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 404,
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/error loading metrics/i)).toBeInTheDocument();
    });
  });

  it("renders metrics data when fetch succeeds", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockMetrics,
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Quality Metrics")).toBeInTheDocument();
      expect(screen.getByText("L4 — Managed")).toBeInTheDocument();
      expect(screen.getAllByText("Pass")).toHaveLength(2);
      expect(screen.getByText("Fail")).toBeInTheDocument();
    });
  });

  it("renders behavioral gate values", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockMetrics,
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("PR Acceptance")).toBeInTheDocument();
      expect(screen.getAllByText("PR Revert Rate").length).toBeGreaterThan(0);
      expect(screen.getAllByText("CI Flake Rate").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Eval Pass Rate").length).toBeGreaterThan(0);
    });
  });

  it("renders history entries", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockMetrics,
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("2026-04-01")).toBeInTheDocument();
      expect(screen.getByText("2026-05-01")).toBeInTheDocument();
    });
  });

  it("renders criteria from main by level breakdown", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockMetrics,
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Level 1")).toBeInTheDocument();
      expect(screen.getByText("Level 2")).toBeInTheDocument();
      expect(screen.getByText("Level 4")).toBeInTheDocument();
    });
  });

  it("renders raw JSON link", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockMetrics,
    });
    renderPage();
    await waitFor(() => {
      const link = screen.getByText("View raw JSON");
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute("href", "/metrics.json");
    });
  });

  it("does not render a stale-data notice when generatedAt is within 14 days", async () => {
    const fresh = { ...MOCK_METRICS, generatedAt: new Date().toISOString() };
    mockFetch.mockResolvedValue({ ok: true, json: async () => fresh });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Integrated")).toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders a stale-data notice when generatedAt is older than 14 days", async () => {
    const stale = {
      ...MOCK_METRICS,
      generatedAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString(),
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => stale });
    renderPage();

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(screen.getByText(/stale/i)).toBeInTheDocument();
    });
  });

  it("renders recent AI changes as external PR links with merge dates", async () => {
    const withChanges = {
      ...MOCK_METRICS,
      recentAgentChanges: [
        {
          number: 3210,
          title: "feat(metrics): show recent AI changes",
          url: "https://github.com/mattbutlerengineering/mattbutlerengineering/pull/3210",
          mergedAt: "2026-07-20T12:00:00Z",
        },
        {
          number: 3199,
          title: "fix(status): handle degraded health",
          url: "https://github.com/mattbutlerengineering/mattbutlerengineering/pull/3199",
          mergedAt: "2026-07-18T12:00:00Z",
        },
      ],
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => withChanges });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Recent AI Changes")).toBeInTheDocument();
    });

    const link = screen.getByText("feat(metrics): show recent AI changes").closest("a");
    expect(link).toHaveAttribute(
      "href",
      "https://github.com/mattbutlerengineering/mattbutlerengineering/pull/3210"
    );
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText(/#3210/)).toBeInTheDocument();
    expect(screen.getByText(/Jul 20, 2026/)).toBeInTheDocument();
    expect(screen.getByText(/#3199/)).toBeInTheDocument();
  });

  it("renders an empty state when there are no recent AI changes", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ ...MOCK_METRICS, recentAgentChanges: [] }),
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Recent AI Changes")).toBeInTheDocument();
    });
    expect(screen.getByText(/No recent changes/i)).toBeInTheDocument();
  });

  it("renders a stale eval reading as 'not measured', never a percentage (#5858)", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_METRICS,
        behavioral: {
          ...MOCK_METRICS.behavioral,
          evalPassRate: null,
          evalMedianScore: null,
          evalsStale: true,
          evalsLastRun: "2026-05-10T12:00:00.000Z",
        },
      }),
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText("Eval Pass Rate").length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/Stale — last measured May 10, 2026/)).toBeInTheDocument();
    expect(screen.queryByText("90.0%")).not.toBeInTheDocument();
    expect(screen.queryByText("0.0%")).not.toBeInTheDocument();
  });

  it("shows an empty state when no judged eval run exists (#7581)", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_METRICS,
        behavioral: {
          ...MOCK_METRICS.behavioral,
          evalPassRate: null,
          evalMedianScore: null,
          evalsStale: true,
          evalsLastRun: null,
        },
      }),
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText("Eval Pass Rate").length).toBeGreaterThan(0);
    });
    expect(screen.getByText("No judged runs yet")).toBeInTheDocument();
  });

  it("flags a non-null eval reading older than the freshness window as stale", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_METRICS,
        behavioral: {
          ...MOCK_METRICS.behavioral,
          evalPassRate: 0.9,
          evalsStale: false,
          evalsLastRun: "2026-05-10T12:00:00.000Z",
        },
      }),
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText("Eval Pass Rate").length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/Stale — last measured May 10, 2026/)).toBeInTheDocument();
    expect(screen.queryByText("90.0%")).not.toBeInTheDocument();
  });

  it("dates a fresh eval pass rate so the figure carries a freshness signal (#9042)", async () => {
    const lastRun = new Date().toISOString();
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_METRICS,
        behavioral: {
          ...MOCK_METRICS.behavioral,
          evalPassRate: 0.8,
          evalsStale: false,
          evalsLastRun: lastRun,
          evalsWindowDays: 30,
          evalsResultCount: 14,
        },
      }),
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("80.0%")).toBeInTheDocument();
    });
    expect(
      screen.getByText(`30-day average of 14 task results. Last run ${formatDate(lastRun)}`)
    ).toBeInTheDocument();
  });

  it("renders a count gate as a count, not a percentage (auto-qa-tuning-history)", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_METRICS,
        behavioralGates: [
          { level: 5, name: "auto-qa-tuning-history", passed: true, value: 29, threshold: 1 },
        ],
      }),
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/auto qa tuning history/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/L5: 29 \(threshold: 1\)/)).toBeInTheDocument();
    expect(screen.queryByText(/100\.0%/)).not.toBeInTheDocument();
  });

  it("renders a count gate below its threshold as Fail", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_METRICS,
        behavioralGates: [
          { level: 5, name: "auto-qa-tuning-history", passed: false, value: 0, threshold: 1 },
        ],
      }),
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Fail")).toBeInTheDocument();
    });
    expect(screen.queryByText("Pass")).not.toBeInTheDocument();
    expect(screen.getByText(/L5: 0 \(threshold: 1\)/)).toBeInTheDocument();
  });

  it("renders a null revert rate as 'Unverifiable', never 0% (#5858)", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_METRICS,
        behavioral: { ...MOCK_METRICS.behavioral, agentPrRevertRate: null },
      }),
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText("PR Revert Rate").length).toBeGreaterThan(0);
    });
    expect(screen.getByText("Unverifiable")).toBeInTheDocument();
    expect(screen.queryByText("0.0%")).not.toBeInTheDocument();
  });

  it("renders without crashing against metrics.json lacking recentAgentChanges", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => MOCK_METRICS });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Recent AI Changes")).toBeInTheDocument();
    });
    expect(screen.getByText(/No recent changes/i)).toBeInTheDocument();
    expect(screen.getByText("Integrated")).toBeInTheDocument();
  });

  describe("history collapse (#12038)", () => {
    function historyOf(count: number) {
      return Array.from({ length: count }, (_, i) => ({
        date: `2026-01-${String(i + 1).padStart(2, "0")}`,
        level: 3,
        detected: 40,
        total: 60,
      }));
    }

    function historyDates(container: HTMLElement): string[] {
      return Array.from(container.querySelectorAll(".historyRow")).map(
        (row) => row.querySelector(".historyCell")?.textContent ?? ""
      );
    }

    it("shows the newest 30 rows, then all after Show older", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...MOCK_METRICS, history: historyOf(45) }),
      });
      const { container } = renderPage();

      const button = await screen.findByRole("button", { name: "Show older (15 more)" });
      expect(button).toHaveAttribute("aria-expanded", "false");
      const collapsed = historyDates(container);
      expect(collapsed).toHaveLength(30);
      expect(collapsed[0]).toBe("2026-01-45");
      expect(collapsed[29]).toBe("2026-01-16");

      fireEvent.click(button);

      expect(historyDates(container)).toHaveLength(45);
      expect(screen.getByRole("button", { expanded: true })).toBeInTheDocument();
    });

    it("renders no button with 30 or fewer entries", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...MOCK_METRICS, history: historyOf(10) }),
      });
      const { container } = renderPage();

      await screen.findByText("Current Level");
      expect(historyDates(container)).toHaveLength(10);
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });

    it("renders no button at exactly 30 entries", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...MOCK_METRICS, history: historyOf(30) }),
      });
      renderPage();

      await screen.findByText("Current Level");
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });
  });

  describe("eval staleness and bar clamping", () => {
    it("hides numeric evalPassRate and fresh caption when evalsStale is true with a recent date", async () => {
      const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...MOCK_METRICS,
          behavioral: {
            ...MOCK_METRICS.behavioral,
            evalPassRate: 0.73,
            evalsStale: true,
            evalsLastRun: recent,
          },
        }),
      });
      renderPage();

      await screen.findByText("Current Level");
      expect(screen.getByText(`Stale — last measured ${formatDate(recent)}`)).toBeInTheDocument();
      expect(screen.queryByText("73.0%")).not.toBeInTheDocument();
      expect(screen.queryByText(/Last run /)).not.toBeInTheDocument();
    });

    it("renders 'No judged runs yet' when evalsStale is true with evalsLastRun null", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...MOCK_METRICS,
          behavioral: {
            ...MOCK_METRICS.behavioral,
            evalPassRate: 0.73,
            evalsStale: true,
            evalsLastRun: null,
          },
        }),
      });
      renderPage();

      await screen.findByText("Current Level");
      expect(screen.getByText("No judged runs yet")).toBeInTheDocument();
      expect(screen.queryByText("73.0%")).not.toBeInTheDocument();
    });

    it("renders 0% instead of NaN% when summary.total is 0 and clamps coverage above 100%", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...MOCK_METRICS,
          summary: { detected: 0, total: 0, coverage: 1.5 },
          detectedByLevel: { "1": 0 },
        }),
      });
      const { container } = renderPage();

      await screen.findByText("Current Level");
      expect(container.querySelector(".progressFill")).toHaveStyle({ width: "100%" });
      expect(container.querySelector(".levelBarFill")).toHaveStyle({ width: "0%" });
    });
  });

  it('announces load errors with role="alert"', async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));
    renderPage();

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Error loading metrics.*Network error/);
    });
  });

  it("renders an unverifiable behavioral gate with a neutral badge and em-dash instead of Fail or null", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_METRICS,
        behavioralGates: [
          {
            level: 6,
            name: "human-touch-ratio",
            passed: false,
            value: null,
            threshold: 0.5,
            unverifiable: true,
          },
          {
            level: 5,
            name: "auto-qa-tuning-history",
            passed: false,
            value: null,
            threshold: 1,
            unverifiable: true,
          },
        ],
      }),
    });
    renderPage();

    await screen.findByText("Current Level");
    const badges = screen.getAllByText("Unverifiable");
    expect(badges).toHaveLength(2);
    for (const badge of badges) {
      expect(badge).toHaveAttribute("data-variant", "neutral");
    }
    expect(screen.getByText("L6: — (threshold: 50.0%)")).toBeInTheDocument();
    expect(screen.getByText("L5: — (threshold: 1)")).toBeInTheDocument();
    expect(screen.queryByText(/null/)).not.toBeInTheDocument();
    expect(screen.queryByText("Fail")).not.toBeInTheDocument();
  });

  it("renders em-dash instead of NaN or Infinity for non-finite gate values and thresholds", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...MOCK_METRICS,
        behavioralGates: [
          {
            level: 3,
            name: "ci-flake-rate",
            passed: false,
            value: Number.NaN,
            threshold: Number.POSITIVE_INFINITY,
          },
        ],
      }),
    });
    renderPage();

    await screen.findByText("Current Level");
    expect(screen.getByText("L3: — (threshold: —)")).toBeInTheDocument();
    expect(screen.queryByText(/NaN|Infinity/)).not.toBeInTheDocument();
  });
});
