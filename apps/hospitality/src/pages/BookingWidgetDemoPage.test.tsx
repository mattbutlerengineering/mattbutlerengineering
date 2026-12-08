/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { BookingWidgetDemoPage } from "./BookingWidgetDemoPage.js";
import { ApiClientError } from "@mbe/api-client";
import { ERROR_COPY } from "../lib/describe-api-error.js";

/** A 500 the way `@mbe/api-client` raises it: `raw` is "<METHOD> <path> failed: 500 …". */
function serverError(method: string, path: string): ApiClientError {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "Internal Server Error",
    },
    method,
    path
  );
}
import type React from "react";

const venueCtx = vi.hoisted(() => ({ current: {} as any }));

const mockNavigate = vi.fn();

vi.mock("react-router", () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock("../contexts/VenueContext.js", () => ({ useVenue: () => venueCtx.current }));

vi.mock("../components/PageHeader", () => ({
  PageHeader: ({ title }: any) => <div data-testid="page-header">{title}</div>,
}));

vi.mock("../components/ErrorRetryBanner", () => ({
  ErrorRetryBanner: ({
    title,
    error,
    onRetry,
  }: {
    title?: string;
    error: string;
    onRetry: () => void;
  }) => (
    <div data-testid="error-retry-banner">
      <strong>{title}</strong>
      <span>{error}</span>
      <button data-testid="retry-button" onClick={onRetry}>
        Retry
      </button>
    </div>
  ),
}));

// Captures the last onSetHours callback the page passed down, so tests can
// invoke it directly without rendering extra interactive markup that would
// change the mocked widget's textContent assertions below.
let lastOnSetHours: (() => void) | undefined;

// Imports the real (pure, separately unit-tested) hasOperatingHours module
// directly so its wiring here is genuinely exercised, without pulling in the
// rest of the heavy booking-widget barrel (Stripe, GuestDetailsForm, etc.).
vi.mock("../components/booking-widget", async () => {
  const { hasOperatingHours } = await import("../components/booking-widget/hasOperatingHours.js");
  const { WidgetLocaleScope } = await import("../components/booking-widget/WidgetLocaleScope.js");
  return {
    WidgetLocaleScope,
    BookingWidget: ({ venueId, audience, hasOperatingHours: hasHours, onSetHours }: any) => {
      lastOnSetHours = onSetHours;
      return (
        <div
          data-testid="booking-widget"
          data-audience={audience}
          data-has-operating-hours={String(hasHours)}
        >
          {venueId}
        </div>
      );
    },
    hasOperatingHours,
  };
});
vi.mock("./highlight-embed-code.js", () => ({
  highlightEmbedCode: (code: string) => code,
}));
vi.mock("./BookingWidgetDemoPage.module.css", () => ({
  default: {
    container: "container",
    previewHeader: "previewHeader",
    previewCard: "previewCard",
    deviceFrameWrapper: "deviceFrameWrapper",
    deviceFrame: "deviceFrame",
    frameSizeLabel: "frameSizeLabel",
    codeCard: "codeCard",
    codeHeader: "codeHeader",
    codeBlock: "codeBlock",
    codeBlockPre: "codeBlockPre",
    featuresGrid: "featuresGrid",
    featureCard: "featureCard",
    featureTop: "featureTop",
    featureIconWrapper: "featureIconWrapper",
    featureIcon: "featureIcon",
    featureTitle: "featureTitle",
    featureIconAccent: "featureIconAccent",
    featureIconSuccess: "featureIconSuccess",
    featureIconMixed: "featureIconMixed",
    featureIconColorAccent: "a",
    featureIconColorSuccess: "b",
    featureIconColorMixed: "c",
  },
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  PaperLoader: (props: { "aria-label": string }) => (
    <div role="img" aria-label={props["aria-label"]} />
  ),
  PaperTicket: ({ children, stub }: { children: React.ReactNode; stub: React.ReactNode }) => (
    <div>
      {children}
      {stub}
    </div>
  ),
  PaperStamp: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  PaperEnvelope: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Alert: ({ children, variant }: any) => (
    <div data-testid="alert" data-variant={variant}>
      {children}
    </div>
  ),
  Badge: ({ children }: any) => <span data-testid="badge">{children}</span>,
  Banner: ({
    children,
    variant,
    action,
  }: {
    children: React.ReactNode;
    variant?: string;
    action?: React.ReactNode;
  }) => (
    <div data-testid="banner" data-variant={variant}>
      {children}
      {action}
    </div>
  ),
  Button: ({ children, onClick, variant, size }: any) => (
    <button onClick={onClick} data-variant={variant} data-size={size}>
      {children}
    </button>
  ),
  Card: ({ children, "data-testid": dataTestId, ...rest }: any) => (
    <div data-testid={dataTestId ?? "card"} {...rest}>
      {children}
    </div>
  ),
  Divider: () => <hr data-testid="divider" />,
  SegmentedControl: ({ segments, value, onChange }: any) => (
    <div data-testid="segmented-control">
      {segments?.map((s: any) => (
        <button
          key={s.id}
          data-testid={`segment-${s.id}`}
          data-active={s.id === value}
          onClick={() => onChange?.(s.id)}
        >
          {s.label}
        </button>
      ))}
    </div>
  ),
  Select: ({ options, value, onChange, label }: any) => (
    <select
      data-testid={`select-${label}`}
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    >
      {options?.map((o: any) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: any) => <div data-testid="skeleton-group">{children}</div>,
  Stack: ({ children }: any) => <div>{children}</div>,
  Text: ({ children }: any) => <span>{children}</span>,
}));

/* ── Test data ──────────────────────────────── */

const mockVenues = [
  {
    id: "v-1",
    name: "Downtown Grill",
    settings: { maxPartySize: 10 },
  },
  {
    id: "v-2",
    name: "Uptown Bistro",
    settings: { maxPartySize: 6 },
  },
];

const refetchVenues = vi.fn();

function setSidebarVenue(index: number | null, overrides: Record<string, unknown> = {}) {
  const selectedVenue = index === null ? null : { ...mockVenues[index], ...overrides };
  venueCtx.current = {
    venues: mockVenues,
    selectedVenue,
    selectedVenueId: selectedVenue?.id ?? null,
    isLoading: false,
    venuesError: null,
    refetchVenues,
  };
}

function renderPage() {
  return render(<BookingWidgetDemoPage />);
}

describe("BookingWidgetDemoPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setSidebarVenue(0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows loading skeleton initially", () => {
    venueCtx.current = { ...venueCtx.current, isLoading: true, selectedVenue: null };
    renderPage();

    const skeletons = screen.getAllByTestId("skeleton");
    expect(skeletons.length).toBeGreaterThan(0);
    expect(screen.getByTestId("skeleton-group")).toBeDefined();
  });

  it("has no venue dropdown of its own", async () => {
    renderPage();

    await screen.findByTestId("booking-widget");
    expect(screen.queryByTestId("select-Venue")).toBeNull();
  });

  it("follows the sidebar venue: preview and embed snippet update when it changes", async () => {
    const view = renderPage();
    expect((await screen.findByTestId("booking-widget")).textContent).toBe("v-1");
    expect(screen.getByTestId("embed-coming-soon").textContent).toContain("maxPartySize: 10");

    setSidebarVenue(1);
    view.rerender(<BookingWidgetDemoPage />);

    expect(screen.getByTestId("booking-widget").textContent).toBe("v-2");
    const embed = screen.getByTestId("embed-coming-soon").textContent;
    expect(embed).toContain("venueId: 'v-2'");
    expect(embed).toContain("maxPartySize: 6");
  });

  it("keeps the embedded guest widget preview untinted (data-identity none)", async () => {
    renderPage();
    const widget = await screen.findByTestId("booking-widget");
    expect(widget.closest("[data-identity]")?.getAttribute("data-identity")).toBe("none");
  });

  it("shows info alert when no venue is selected", async () => {
    setSidebarVenue(null);
    renderPage();

    await waitFor(() => {
      const alerts = screen.getAllByTestId("alert");
      const noVenuesAlert = alerts.find((a) => a.textContent?.includes("No venues found"));
      expect(noVenuesAlert).toBeDefined();
      expect(noVenuesAlert!.getAttribute("data-variant")).toBe("info");
    });
  });

  it("renders device frame switcher with 3 segments", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("segmented-control")).toBeDefined();
    });

    expect(screen.getByTestId("segment-desktop")).toBeDefined();
    expect(screen.getByTestId("segment-tablet")).toBeDefined();
    expect(screen.getByTestId("segment-mobile")).toBeDefined();
  });

  it("shows ErrorRetryBanner when fetch fails", async () => {
    venueCtx.current = {
      ...venueCtx.current,
      selectedVenue: null,
      selectedVenueId: null,
      venuesError: serverError("GET", "/api/v1/venues"),
    };
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("error-retry-banner")).toBeDefined();
    });
    expect(screen.getByText("Couldn't load venues.")).toBeDefined();
    expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
    expect(screen.queryByText(/failed: 500/)).toBeNull();
  });

  it("retries venue fetch when retry button is clicked", async () => {
    venueCtx.current = { ...venueCtx.current, venuesError: new Error("Timeout") };
    renderPage();

    screen.getByTestId("retry-button").click();
    expect(refetchVenues).toHaveBeenCalledTimes(1);
  });

  it("renders 3 feature cards", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Real-time Availability")).toBeDefined();
    });

    expect(screen.getByText("10-Minute Hold")).toBeDefined();
    expect(screen.getByText("Instant Confirmation")).toBeDefined();
  });

  it("renders BookingWidget with selected venue ID", async () => {
    renderPage();

    await waitFor(() => {
      const widget = screen.getByTestId("booking-widget");
      expect(widget).toBeDefined();
      expect(widget.textContent).toBe("v-1");
    });
  });

  it("renders BookingWidget with the staff audience", async () => {
    renderPage();

    await waitFor(() => {
      const widget = screen.getByTestId("booking-widget");
      expect(widget.getAttribute("data-audience")).toBe("staff");
    });
  });

  it("passes hasOperatingHours=false when the selected venue has no hours configured", async () => {
    // mockVenues entries carry no operatingHours field — matches an
    // unconfigured venue.
    renderPage();

    await waitFor(() => {
      const widget = screen.getByTestId("booking-widget");
      expect(widget.getAttribute("data-has-operating-hours")).toBe("false");
    });
  });

  it("passes hasOperatingHours=true once the selected venue has hours configured", async () => {
    setSidebarVenue(0, { operatingHours: { monday: { open: "09:00", close: "22:00" } } });
    renderPage();

    await waitFor(() => {
      const widget = screen.getByTestId("booking-widget");
      expect(widget.getAttribute("data-has-operating-hours")).toBe("true");
    });
  });

  it("navigates to /availability when the widget's set-hours prompt is triggered", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("booking-widget")).toBeDefined();
    });

    lastOnSetHours?.();
    expect(mockNavigate).toHaveBeenCalledWith("/availability");
  });

  it("embed code example contains the selected venue ID", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("embed-coming-soon")).toBeDefined();
    });

    expect(document.body.textContent).toContain("v-1");
  });

  it("embed code section shows a coming soon indicator", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("embed-coming-soon")).toBeDefined();
    });

    expect(screen.getByTestId("embed-coming-soon")).toBeDefined();
  });

  it("embed code section does not reference widget.js", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("embed-coming-soon")).toBeDefined();
    });

    expect(document.body.innerHTML).not.toContain("widget.js");
  });

  it("page renders correctly with coming soon section visible", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("embed-coming-soon")).toBeDefined();
    });

    expect(screen.getByTestId("embed-coming-soon")).toBeDefined();
    const comingSoonTexts = screen.getAllByText(/embeddable widget/i);
    expect(comingSoonTexts.length).toBeGreaterThan(0);
  });

  it("shows a prominent preview banner labeling the page as coming soon", async () => {
    renderPage();

    const banner = await screen.findByTestId("banner");
    expect(banner).toBeDefined();
    expect(banner.getAttribute("data-variant")).toBe("accent");
    expect(banner.textContent).toMatch(/preview only/i);
    expect(banner.textContent).toMatch(/not live yet/i);
  });

  it("labels the preview and embed sections with a coming soon badge", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("embed-coming-soon")).toBeDefined();
    });

    const comingSoonBadges = screen.getAllByText("Coming soon");
    expect(comingSoonBadges.length).toBeGreaterThanOrEqual(2);
  });

  it("embed section no longer presents as ready-to-use", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("embed-coming-soon")).toBeDefined();
    });

    expect(screen.queryByText("Copy")).toBeNull();
    expect(screen.queryByText("Copied!")).toBeNull();
    expect(screen.getAllByText(/not functional yet/i).length).toBeGreaterThan(0);
  });
});
