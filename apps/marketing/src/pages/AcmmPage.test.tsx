/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AcmmPage } from "./AcmmPage.js";

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Badge: ({ children, variant }: any) => <span data-variant={variant}>{children}</span>,
  Button: ({ children, onClick, "aria-expanded": expanded, "aria-label": label }: any) => (
    <button type="button" onClick={onClick} aria-expanded={expanded} aria-label={label}>
      {children}
    </button>
  ),
  Card: ({ children, className }: any) => <div className={className}>{children}</div>,
  Heading: ({ children }: any) => <h2>{children}</h2>,
  Spinner: ({ size }: any) => <div data-testid="spinner" data-size={size} />,
  Text: ({ children, className, role }: any) => (
    <span className={className} role={role}>
      {children}
    </span>
  ),
}));

vi.mock("./AcmmPage.module.css", () => ({
  default: {
    container: "container",
    header: "header",
    subtitle: "subtitle",
    meta: "meta",
    error: "error",
    loading: "loading",
    wsCard: "wsCard",
    wsHeader: "wsHeader",
    levelDisplay: "levelDisplay",
    levelNumber: "levelNumber",
    levelInfo: "levelInfo",
    wsName: "wsName",
    wsLevel: "wsLevel",
    wsCoverage: "wsCoverage",
    coverageLabel: "coverageLabel",
    progressTrack: "progressTrack",
    progressFill: "progressFill",
    wsDetails: "wsDetails",
    detailSection: "detailSection",
    detailLabel: "detailLabel",
    gateList: "gateList",
    gateRow: "gateRow",
    gateRowName: "gateRowName",
    gateRowValue: "gateRowValue",
    criteriaList: "criteriaList",
    criteriaRow: "criteriaRow",
    passIcon: "passIcon",
    failIcon: "failIcon",
    criteriaId: "criteriaId",
    jsonLink: "jsonLink",
    toggleGlyph: "toggleGlyph",
  },
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

beforeEach(() => {
  vi.clearAllMocks();
});

// Midday UTC on purpose: formatDate() renders in the local timezone via
// toLocaleDateString, so a late-UTC timestamp (e.g. 19:23Z or 21:42Z) rolls
// over to the next calendar day under TZ=Asia/Tokyo (UTC+9). Noon UTC stays
// on the same calendar day for every real timezone from UTC-11 to UTC+11.
const STALE_EVALS_REPORT = {
  schema: "acmm-report/v2",
  generatedAt: "2026-09-28T12:00:00.000Z",
  repo: {
    currentLevel: 6,
    levelName: "Fully Autonomous",
    role: "Strategist",
    // Audited the same day the report was generated, in this fixture.
    lastRun: "2026-09-28T12:00:00.000Z",
    summary: { detected: 97, total: 114, coverage: 0.8508771929824561 },
    behavioral: {
      ciFlakeRate: 0,
      agentPrAcceptanceRate: 0.9841269841269841,
      agentPrRevertRate: 0,
      evalPassRate: null,
      evalsStale: true,
      evalsLastRun: "2026-05-10T12:00:00.000Z",
    },
    checks: {
      "acmm:prereq-test-suite": { passed: true },
      "acmm:claude-md": { passed: true },
      "acmm:editor-config": { passed: false },
    },
    behavioralGates: [
      {
        level: 3,
        name: "ci-flake-rate",
        passed: true,
        value: 0,
        threshold: 0.2,
        unverifiable: false,
      },
      {
        level: 6,
        name: "agent-pr-revert-rate",
        passed: false,
        value: 0.15,
        threshold: 0.1,
        unverifiable: false,
      },
      // #5852 gates that couldn't be checked carry `unverifiable: true` and a
      // null value — must render without crashing or printing "null".
      {
        level: 6,
        name: "human-touch-ratio",
        passed: false,
        value: null,
        threshold: 0.5,
        unverifiable: true,
      },
    ],
  },
};

const FRESH_EVALS_REPORT = {
  ...STALE_EVALS_REPORT,
  repo: {
    ...STALE_EVALS_REPORT.repo,
    behavioral: {
      ...STALE_EVALS_REPORT.repo.behavioral,
      evalPassRate: 0.865,
      evalsStale: false,
      evalsLastRun: "2026-09-25T12:00:00.000Z",
      evalsWindowDays: 30,
      evalsResultCount: 37,
    },
  },
};

// Audit ran months before the report was (re)generated — the header must
// show the OLDER lastRun date, never the newer generatedAt.
const OLD_AUDIT_REPORT = {
  ...STALE_EVALS_REPORT,
  generatedAt: "2026-09-28T12:00:00.000Z",
  repo: {
    ...STALE_EVALS_REPORT.repo,
    lastRun: "2026-05-10T12:00:00.000Z",
  },
};

describe("AcmmPage", () => {
  it("renders loading spinner initially", () => {
    mockFetch.mockImplementation(() => new Promise(() => {}));
    render(<AcmmPage />);
    expect(screen.getByTestId("spinner")).toBeInTheDocument();
    expect(screen.getByText("ACMM Dashboard")).toBeInTheDocument();
  });

  it("renders error when fetch fails", async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText(/Error loading report.*Network error/)).toBeInTheDocument();
    });
  });

  it("renders error when response is not ok", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404 });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText(/Failed to load report: 404/)).toBeInTheDocument();
    });
  });

  it("fetches /acmm-report.json", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith("/acmm-report.json", {
        signal: expect.any(AbortSignal),
      })
    );
  });

  it("renders the repo level badge, level name, and role", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText("L6")).toBeInTheDocument();
      expect(screen.getByText("Fully Autonomous")).toBeInTheDocument();
      expect(screen.getByText("Strategist")).toBeInTheDocument();
    });
  });

  it("renders a prominent level display matching MetricsPage and a centered header (#12881)", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => {
      const level = screen.getByText("L6");
      expect(level).toHaveClass("levelNumber");
      expect(level).not.toHaveAttribute("data-variant");
      expect(screen.getByText("Fully Autonomous")).toHaveClass("wsName");
    });

    const css = readFileSync(join(__dirname, "AcmmPage.module.css"), "utf8");
    const containerRule = css.match(/\.container\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(containerRule).toMatch(/max-width:\s*56rem/);
    expect(containerRule).toMatch(/padding:\s*var\(--rialto-space-xl\)\s+var\(--rialto-space-md\)/);

    const headerRule = css.match(/\.header\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(headerRule).toMatch(/text-align:\s*center/);
    expect(headerRule).toMatch(/margin-bottom:\s*var\(--rialto-space-2xl\)/);

    const h1Rule = css.match(/\.container\s+h1\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(h1Rule).toMatch(/font-size:\s*var\(--rialto-text-xl\)/);

    const levelNumberRule = css.match(/\.levelNumber\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(levelNumberRule).toMatch(/font-size:\s*var\(--rialto-text-3xl\)/);
    expect(levelNumberRule).toMatch(/font-weight:\s*var\(--rialto-weight-medium\)/);
    expect(levelNumberRule).toMatch(/color:\s*var\(--rialto-text-primary\)/);

    const wsNameRule = css.match(/\.wsName\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(wsNameRule).toMatch(/font-size:\s*var\(--rialto-text-md\)/);
    expect(wsNameRule).toMatch(/font-weight:\s*var\(--rialto-weight-medium\)/);
  });

  it("shows criteria met/total and coverage percent", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText("97/114 criteria")).toBeInTheDocument();
      expect(screen.getByText("85.1%")).toBeInTheDocument();
    });
  });

  it("shows the audited date from repo.lastRun", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText(/Audited Sep 28, 2026/)).toBeInTheDocument();
    });
  });

  it("shows the lastRun date, not generatedAt, when the audit predates the report by months", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => OLD_AUDIT_REPORT });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText(/Audited May 10, 2026/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Sep 28, 2026/)).not.toBeInTheDocument();
  });

  it("falls back to a placeholder when lastRun is missing, without crashing", async () => {
    const noLastRun = {
      ...STALE_EVALS_REPORT,
      repo: { ...STALE_EVALS_REPORT.repo, lastRun: null },
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => noLastRun });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText(/Audited date unknown/)).toBeInTheDocument();
    });
  });

  it("renders stale evals as 'not measured since <date>', never a percentage", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText(/Agent evals: not measured since May 10, 2026/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/86.*pass/)).not.toBeInTheDocument();
  });

  it("renders a live pass rate when evals are fresh", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => FRESH_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(
        screen.getByText(
          /Agent evals: 86.5% pass \(30-day average of 37 task results\), last run Sep 25, 2026/
        )
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/not measured/)).not.toBeInTheDocument();
  });

  it("does not render the old per-workspace grouping headings", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => screen.getByText("Fully Autonomous"));
    expect(screen.queryByText("Services")).not.toBeInTheDocument();
    expect(screen.queryByText("Apps")).not.toBeInTheDocument();
    expect(screen.queryByText("Packages")).not.toBeInTheDocument();
  });

  it("names the criteria toggle and sets aria-expanded", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => screen.getByText("Fully Autonomous"));

    const toggleBtn = screen.getByRole("button", { name: "Show criteria" });
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    expect(toggleBtn).not.toHaveAccessibleName("▼");

    fireEvent.click(toggleBtn);

    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    expect(toggleBtn).toHaveAccessibleName("Hide criteria");
    expect(screen.getByText(/prereq-test-suite/)).toBeInTheDocument();
  });

  it("expands criteria on toggle button click", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => screen.getByText("Fully Autonomous"));

    const toggleBtn = screen.getByRole("button", { name: /criteria/i });
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(screen.getByText(/prereq-test-suite/)).toBeInTheDocument();
      expect(screen.getByText(/editor-config/)).toBeInTheDocument();
    });
  });

  it("renders behavioral gates in the expanded view with name, value/threshold, and pass/fail badges", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => screen.getByText("Fully Autonomous"));

    const toggleBtn = screen.getByRole("button", { name: /criteria/i });
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(screen.getByText("ci flake rate")).toBeInTheDocument();
      expect(screen.getByText("Pass")).toBeInTheDocument();
      expect(screen.getByText("Pass")).toHaveAttribute("data-variant", "success");
      expect(screen.getByText("agent pr revert rate")).toBeInTheDocument();
      expect(screen.getByText("Fail")).toBeInTheDocument();
      expect(screen.getByText("Fail")).toHaveAttribute("data-variant", "error");
      expect(screen.getByText("0 / 0.2")).toBeInTheDocument();
    });
  });

  it("renders an unverifiable gate with a null value without crashing or printing 'null'", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => screen.getByText("Fully Autonomous"));

    const toggleBtn = screen.getByRole("button", { name: /criteria/i });
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(screen.getByText("human touch ratio")).toBeInTheDocument();
      expect(screen.getByText("Unverifiable")).toBeInTheDocument();
      expect(screen.getByText("Unverifiable")).toHaveAttribute("data-variant", "neutral");
      expect(screen.getByText("— / 0.5")).toBeInTheDocument();
    });
    expect(screen.queryByText(/null/)).not.toBeInTheDocument();
  });

  it("strips the local: source prefix from criteria ids like the other sources (#5858)", async () => {
    const withLocal = {
      ...STALE_EVALS_REPORT,
      repo: {
        ...STALE_EVALS_REPORT.repo,
        checks: { ...STALE_EVALS_REPORT.repo.checks, "local:code-graph": { passed: true } },
      },
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => withLocal });
    render(<AcmmPage />);
    await waitFor(() => screen.getByText("Fully Autonomous"));

    const toggleBtn = screen.getByRole("button", { name: /criteria/i });
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(screen.getByText("code-graph")).toBeInTheDocument();
    });
    expect(screen.queryByText(/local:/)).not.toBeInTheDocument();
  });

  it("keeps the source prefix when two sources share a criterion name (#9085)", async () => {
    const withDupes = {
      ...STALE_EVALS_REPORT,
      repo: {
        ...STALE_EVALS_REPORT.repo,
        checks: {
          "acmm:structural-gates": { passed: true },
          "aef:structural-gates": { passed: false },
          "acmm:unique-one": { passed: true },
        },
      },
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => withDupes });
    render(<AcmmPage />);
    await waitFor(() => screen.getByText("Fully Autonomous"));
    fireEvent.click(screen.getByRole("button", { name: /criteria/i }));

    await waitFor(() => {
      expect(screen.getByText("acmm:structural-gates")).toBeInTheDocument();
    });
    expect(screen.getByText("aef:structural-gates")).toBeInTheDocument();
    expect(screen.getByText("unique-one")).toBeInTheDocument();
  });

  it("collapses on second toggle click", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => screen.getByText("Fully Autonomous"));

    const toggleBtn = screen.getByRole("button", { name: /criteria/i });
    fireEvent.click(toggleBtn);
    await waitFor(() => screen.getByText(/prereq-test-suite/));

    fireEvent.click(toggleBtn);
    await waitFor(() => {
      expect(screen.queryByText(/prereq-test-suite/)).not.toBeInTheDocument();
    });
  });

  it("renders raw JSON link", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => STALE_EVALS_REPORT });
    render(<AcmmPage />);
    await waitFor(() => {
      const link = screen.getByText("View raw JSON");
      expect(link).toHaveAttribute("href", "/acmm-report.json");
    });
  });

  it("renders 'not measured yet' instead of '0.0% pass' when evalPassRate is null and evalsStale is false", async () => {
    const nullRateReport = {
      ...STALE_EVALS_REPORT,
      repo: {
        ...STALE_EVALS_REPORT.repo,
        behavioral: {
          ...STALE_EVALS_REPORT.repo.behavioral,
          evalPassRate: null,
          evalsStale: false,
          evalsLastRun: null,
        },
      },
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => nullRateReport });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText("Agent evals: not measured yet")).toBeInTheDocument();
    });
    expect(screen.queryByText(/0\.0% pass/)).not.toBeInTheDocument();
  });

  it("renders 'not measured since <date>' instead of '0.0% pass' when evalPassRate is null with a lastRun date", async () => {
    const nullRateDatedReport = {
      ...STALE_EVALS_REPORT,
      repo: {
        ...STALE_EVALS_REPORT.repo,
        behavioral: {
          ...STALE_EVALS_REPORT.repo.behavioral,
          evalPassRate: null,
          evalsStale: false,
          evalsLastRun: "2026-05-10T12:00:00.000Z",
        },
      },
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => nullRateDatedReport });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText("Agent evals: not measured since May 10, 2026")).toBeInTheDocument();
    });
    expect(screen.queryByText(/0\.0% pass/)).not.toBeInTheDocument();
  });

  it("clamps coverage progress bar width to [0%, 100%] and handles NaN", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...STALE_EVALS_REPORT,
        repo: {
          ...STALE_EVALS_REPORT.repo,
          summary: { detected: 15, total: 10, coverage: 1.5 },
        },
      }),
    });
    const { container, unmount } = render(<AcmmPage />);
    await waitFor(() => screen.getByText("15/10 criteria"));
    expect(container.querySelector(".progressFill")).toHaveStyle({ width: "100%" });
    unmount();

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...STALE_EVALS_REPORT,
        repo: {
          ...STALE_EVALS_REPORT.repo,
          summary: { detected: 0, total: 0, coverage: Number.NaN },
        },
      }),
    });
    const second = render(<AcmmPage />);
    await waitFor(() => screen.getByText("0/0 criteria"));
    expect(second.container.querySelector(".progressFill")).toHaveStyle({ width: "0%" });
  });

  it('announces load errors with role="alert"', async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Error loading report.*Network error/);
    });
  });

  it("aborts the in-flight report fetch on unmount", () => {
    let capturedSignal: AbortSignal | undefined;
    mockFetch.mockImplementation((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal as AbortSignal | undefined;
      return new Promise(() => {});
    });
    const { unmount } = render(<AcmmPage />);
    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("renders fallback placeholders for malformed dates and non-finite metrics instead of Invalid Date or NaN", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...STALE_EVALS_REPORT,
        repo: {
          ...STALE_EVALS_REPORT.repo,
          lastRun: "not-a-date",
          summary: { detected: 0, total: 0, coverage: Number.NaN },
          behavioral: {
            ...STALE_EVALS_REPORT.repo.behavioral,
            evalsLastRun: "bad-date",
          },
          behavioralGates: [
            {
              level: 3,
              name: "ci-flake-rate",
              passed: false,
              value: Number.NaN,
              threshold: Number.POSITIVE_INFINITY,
              unverifiable: false,
            },
          ],
        },
      }),
    });
    render(<AcmmPage />);
    await waitFor(() => {
      expect(screen.getByText(/Audited Unknown/)).toBeInTheDocument();
      expect(screen.getByText(/Agent evals: not measured since Unknown/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /criteria/i }));
    await waitFor(() => {
      expect(screen.getByText("— / —")).toBeInTheDocument();
    });
    expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Infinity/)).not.toBeInTheDocument();
  });
});
