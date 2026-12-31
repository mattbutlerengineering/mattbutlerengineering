import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ElementType, ReactNode } from "react";
import { StatusPage } from "./StatusPage.js";

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Heading: ({ children }: { children?: ReactNode }) => <h1>{children}</h1>,
  Text: ({
    as: Tag = "p",
    children,
    className,
  }: {
    as?: ElementType;
    children?: ReactNode;
    className?: string;
  }) => <Tag className={className}>{children}</Tag>,
  Button: ({ children }: { children?: ReactNode }) => <button>{children}</button>,
  Card: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Badge: ({ children, variant }: { children?: ReactNode; variant?: string }) => (
    <span data-variant={variant}>{children}</span>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  Icon: () => <div />,
  Spinner: () => <div data-testid="spinner" />,
}));

// Mock fetch
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

describe("StatusPage", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("renders loading state", () => {
    mockFetch.mockImplementation(() => new Promise(() => {})); // Never resolves
    render(<StatusPage />);
    expect(screen.getAllByTestId("spinner").length).toBeGreaterThan(0);
  });

  it("reserves a meta line in every service and site card before probes resolve (#9888)", () => {
    mockFetch.mockImplementation(() => new Promise(() => {}));
    render(<StatusPage />);
    const spinnerCards = screen.getAllByTestId("spinner").length;
    // One spinner per loading service/site/CI card; the CI card has no meta line.
    expect(screen.getAllByText("Latency: checking…")).toHaveLength(spinnerCards - 1);
  });

  it("reserves the last-checked line before the first probe round completes", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ status: "ok" }) });
    render(<StatusPage />);
    // Present on first paint so the sections below never shift when probes land.
    expect(screen.getByText("Checking services…")).toBeInTheDocument();
    expect(screen.queryByText(/Last checked:/)).not.toBeInTheDocument();
    expect(await screen.findByText(/Last checked:/)).toBeInTheDocument();
    expect(screen.queryByText("Checking services…")).not.toBeInTheDocument();
  });

  it("renders error status when fetch is rejected", async () => {
    mockFetch.mockRejectedValue(new Error("Network Error"));
    render(<StatusPage />);
    await waitFor(() => {
      expect(screen.getAllByText("Down").length).toBeGreaterThan(0);
    });
    // Page must stay mounted — key elements still present
    expect(screen.getByText("Users API")).toBeInTheDocument();
    expect(screen.getByText("Marketing")).toBeInTheDocument();
  });

  it("renders error status for a row when fetch returns non-ok response", async () => {
    // All fetches return non-ok (e.g., 503)
    mockFetch.mockResolvedValue({ ok: false, json: async () => ({}) });
    render(<StatusPage />);
    await waitFor(() => {
      expect(screen.getAllByText("Down").length).toBeGreaterThan(0);
    });
    // Page must stay mounted
    expect(screen.getByText("Reservations API")).toBeInTheDocument();
    expect(screen.getByText("Hospitality")).toBeInTheDocument();
  });

  it("labels the last-checked time with a time zone", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ status: "ok", version: "1.0.0" }),
    });
    render(<StatusPage />);
    const line = await screen.findByText(/Last checked:/);
    expect(line.textContent).toMatch(
      /\d{1,2}:\d{2}:\d{2}(\s?[AP]M)?\s(UTC|GMT[+-]?\d*|[A-Z]{3,5})\b/
    );
  });

  it("keeps a long version hash in a truncating monospace element", async () => {
    const version = "77f84aca5c5c2c53b92df10b9a3390abcdef1234";
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ status: "ok", version }),
    });
    render(<StatusPage />);
    const versions = await screen.findAllByText(`v${version.slice(0, 7)}`, { selector: "code" });
    // Visible text is the 7-char short hash; the full hash stays on the tooltip.
    expect(versions[0]).toHaveAttribute("title", `v${version}`);
    expect(versions[0]?.tagName).toBe("CODE");
    expect(versions[0]?.parentElement?.tagName).toBe("P");
    const css = readFileSync(join(__dirname, "StatusPage.module.css"), "utf8");
    const versionRule = css.match(/\.version\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(versionRule).toMatch(/font-family:\s*var\(--rialto-font-mono\)/);
    const cardRule = css.match(/\.card\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(cardRule).toMatch(/min-width:\s*0/);
    const metaRule = css.match(/\.meta\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(metaRule).toMatch(/overflow:\s*hidden/);
    expect(metaRule).toMatch(/text-overflow:\s*ellipsis/);
    expect(metaRule).toMatch(/white-space:\s*nowrap/);
    expect(metaRule).toMatch(/min-width:\s*0/);
  });

  it("keeps card titles single-line and cards evenly aligned across rows (#12882)", () => {
    const css = readFileSync(join(__dirname, "StatusPage.module.css"), "utf8");
    const containerRule = css.match(/\.container\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(containerRule).toMatch(/max-width:\s*56rem/);

    const gridRule = css.match(/\.serviceGrid\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(gridRule).toMatch(/minmax\(16rem,\s*1fr\)/);

    const cardRule = css.match(/\.serviceGrid\s+\.card\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(cardRule).toMatch(/padding:\s*var\(--rialto-space-md\)/);
    expect(cardRule).toMatch(/display:\s*flex/);
    expect(cardRule).toMatch(/flex-direction:\s*column/);
    expect(cardRule).toMatch(/justify-content:\s*space-between/);
    expect(cardRule).toMatch(/min-width:\s*0/);

    const nameRule = css.match(/\.serviceName\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(nameRule).toMatch(/white-space:\s*nowrap/);

    const badgeRule = css.match(/\.statusBadge\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(badgeRule).toMatch(/flex-shrink:\s*0/);
  });

  it("renders healthy state", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "healthy",
        timestamp: "2026-05-08T12:00:00Z",
        services: {
          users: { status: "ok", version: "1.0.0", latency: 50 },
          reservations: { status: "ok", version: "1.0.0", latency: 50 },
          agent: { status: "ok", version: "1.0.0", latency: 50 },
        },
        staticSites: {
          marketing: { status: "ok", latency: 10 },
          hospitality: { status: "ok", latency: 10 },
          rialto: { status: "ok", latency: 10 },
        },
        ci: { status: "ok" },
        deploy: { status: "ok" },
      }),
    });
    render(<StatusPage />);
    await waitFor(() => {
      expect(screen.getAllByText("Operational").length).toBeGreaterThan(0);
      expect(screen.getByText("Users API")).toBeInTheDocument();
      expect(screen.getByText("Marketing")).toBeInTheDocument();
    });
  });

  // #9016: /ai-health can show a sensor Unavailable while /status still
  // claims every system Operational — the two views disagreed. The
  // e2eStability sensor's Unavailable state must pull the aggregate badge
  // off "Operational" instead of being invisible to this page.
  it("reflects an Unavailable e2eStability sensor as degraded, not Operational (#9016)", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === "/sensor-report.json") {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            sensors: { e2eStability: { available: false, reason: "no_runs" } },
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ status: "ok", version: "1.0.0" }),
      });
    });
    render(<StatusPage />);
    await waitFor(() => {
      expect(screen.getByText("E2E Tests (main)")).toBeInTheDocument();
    });
    const overall = screen.getByTestId("overall-status");
    expect(within(overall).getByText("Degraded")).toBeInTheDocument();
    expect(within(overall).queryByText("Operational")).not.toBeInTheDocument();
  });

  // #10349: the badges passed `color`, which rialto's Badge does not have, so
  // "Down" and "Operational" rendered in the same neutral grey.
  describe("status badge variants (#10349)", () => {
    it("gives Operational the success variant and Degraded the warning variant", async () => {
      mockFetch.mockImplementation((url: string) => {
        if (url === "/sensor-report.json") {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              sensors: { e2eStability: { available: false, reason: "no_runs" } },
            }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({ status: "ok", version: "1.0.0" }),
        });
      });
      render(<StatusPage />);
      const overall = screen.getByTestId("overall-status");
      await waitFor(() => {
        expect(within(overall).getByText("Degraded")).toBeInTheDocument();
      });
      // Overall badge and the E2E signal card.
      const degraded = screen.getAllByText("Degraded");
      expect(degraded.length).toBeGreaterThanOrEqual(2);
      for (const badge of degraded) expect(badge).toHaveAttribute("data-variant", "warning");
      // Service cards and static-site cards.
      const operational = screen.getAllByText("Operational");
      expect(operational.length).toBeGreaterThanOrEqual(2);
      for (const badge of operational) expect(badge).toHaveAttribute("data-variant", "success");
    });

    it("gives Down the error variant", async () => {
      mockFetch.mockRejectedValue(new Error("Network Error"));
      render(<StatusPage />);
      const down = await screen.findAllByText("Down");
      for (const badge of down) expect(badge).toHaveAttribute("data-variant", "error");
    });

    it("keeps the still-checking overall badge neutral", () => {
      mockFetch.mockImplementation(() => new Promise(() => {}));
      render(<StatusPage />);
      const overall = screen.getByTestId("overall-status");
      expect(within(overall).getByText("Checking...")).toHaveAttribute("data-variant", "neutral");
    });
  });

  it("links to the independent GitHub Pages Upptime status monitor (#12910)", () => {
    mockFetch.mockImplementation(() => new Promise(() => {}));
    render(<StatusPage />);
    const link = screen.getByRole("link", { name: /independent status page/i });
    expect(link).toHaveAttribute("href", "https://mattbutlerengineering.github.io/status/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");

    const css = readFileSync(join(__dirname, "StatusPage.module.css"), "utf8");
    const linkRule = css.match(/\.independentLink\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(linkRule).toMatch(/color:\s*var\(--rialto-warning\)/);
  });

  it("aborts in-flight probe fetches on unmount and ignores late resolutions", async () => {
    const capturedSignals: AbortSignal[] = [];
    const resolvers: Array<(value: { ok: boolean; json: () => Promise<unknown> }) => void> = [];
    mockFetch.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.signal) capturedSignals.push(init.signal);
      return new Promise((resolve) => {
        resolvers.push(resolve);
      });
    });

    const { unmount } = render(<StatusPage />);
    expect(capturedSignals.length).toBeGreaterThan(0);
    expect(capturedSignals.every((signal) => !signal.aborted)).toBe(true);

    unmount();
    expect(capturedSignals.every((signal) => signal.aborted)).toBe(true);

    await act(async () => {
      for (const resolve of resolvers) {
        resolve({ ok: true, json: async () => ({ status: "ok" }) });
      }
      await Promise.resolve();
    });
  });

  it("ignores stale poll responses when a newer 30s poll finishes first", async () => {
    vi.useFakeTimers();
    try {
      const poll1Signals: AbortSignal[] = [];
      const poll1Resolvers: Array<(value: { ok: boolean; json: () => Promise<unknown> }) => void> =
        [];
      let isPoll2 = false;

      mockFetch.mockImplementation((url: string, init?: RequestInit) => {
        if (!isPoll2) {
          if (init?.signal) poll1Signals.push(init.signal);
          return new Promise((resolve) => {
            poll1Resolvers.push(resolve);
          });
        }
        if (url === "/sensor-report.json") {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              sensors: { e2eStability: { available: true } },
            }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({ status: "ok", version: "2.0.0" }),
        });
      });

      render(<StatusPage />);
      expect(poll1Signals.length).toBeGreaterThan(0);
      expect(poll1Signals.every((signal) => !signal.aborted)).toBe(true);

      isPoll2 = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });

      expect(poll1Signals.every((signal) => signal.aborted)).toBe(true);
      expect(screen.getAllByText("Operational").length).toBeGreaterThan(0);
      expect(screen.getAllByText("v2.0.0").length).toBeGreaterThan(0);

      await act(async () => {
        for (const resolve of poll1Resolvers) {
          resolve({ ok: false, json: async () => ({}) });
        }
        await Promise.resolve();
      });

      expect(screen.getAllByText("Operational").length).toBeGreaterThan(0);
      expect(screen.getAllByText("v2.0.0").length).toBeGreaterThan(0);
      expect(screen.queryByText("Down")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
