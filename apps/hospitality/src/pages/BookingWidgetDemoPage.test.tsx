/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import { ERROR_COPY } from "../lib/describe-api-error.js";
import { BookingWidgetDemoPage } from "./BookingWidgetDemoPage.js";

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

const venueCtx = vi.hoisted(() => ({ current: {} as any }));
const mockNavigate = vi.fn();
const mockGenerateQrSvg = vi.hoisted(() =>
  vi.fn(
    async (url: string) => `<svg data-url="${url}" viewBox="0 0 21 21"><path d="M0 0h1"/></svg>`
  )
);
const mockDownloadQrSvg = vi.hoisted(() => vi.fn());

vi.mock("react-router", () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock("../contexts/VenueContext.js", () => ({ useVenue: () => venueCtx.current }));

vi.mock("../utils/qr-svg.js", () => ({
  generateQrSvg: mockGenerateQrSvg,
  qrSvgToDataUrl: (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  downloadQrSvg: mockDownloadQrSvg,
}));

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

let lastOnSetHours: (() => void) | undefined;

vi.mock("../components/booking-widget", async () => {
  const { hasOperatingHours } = await import("../components/booking-widget/hasOperatingHours.js");
  const { WidgetLocaleScope } = await import("../components/booking-widget/WidgetLocaleScope.js");
  const { VenueThemeScope } = await import("../components/booking-widget/VenueThemeScope.js");
  return {
    WidgetLocaleScope,
    VenueThemeScope,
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

vi.mock("@mattbutlerengineering/rialto", () => ({
  Alert: ({ children, variant }: any) => (
    <div data-testid="alert" data-variant={variant}>
      {children}
    </div>
  ),
  Badge: ({ children }: any) => <span data-testid="badge">{children}</span>,
  Button: ({ children, onClick, variant, size, disabled }: any) => (
    <button onClick={onClick} data-variant={variant} data-size={size} disabled={disabled}>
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
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: any) => <div data-testid="skeleton-group">{children}</div>,
  Stack: ({ children }: any) => <div>{children}</div>,
  Text: ({ children }: any) => <span>{children}</span>,
}));

const mockVenues = [
  {
    id: "v-1",
    name: "Downtown Grill",
    slug: "downtown-grill",
    settings: {
      maxPartySize: 10,
      theme: { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" },
    },
  },
  {
    id: "v-2",
    name: "Uptown Bistro",
    slug: "uptown-bistro",
    settings: { maxPartySize: 6 },
  },
];

const refetchVenues = vi.fn();

function setSidebarVenue(index: number | null, overrides: Record<string, unknown> = {}) {
  const base = index === null ? null : mockVenues[index]!;
  const selectedVenue = base ? { ...base, ...overrides } : null;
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

describe("BookingWidgetDemoPage (Direct Booking & Share Kit #12873)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setSidebarVenue(0);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows loading skeleton initially", () => {
    venueCtx.current = { ...venueCtx.current, isLoading: true, selectedVenue: null };
    renderPage();

    expect(screen.getAllByTestId("skeleton").length).toBeGreaterThan(0);
    expect(screen.getByTestId("skeleton-group")).toBeDefined();
  });

  it("shows the live shareable booking URL with Copy and Open Public Page controls", async () => {
    renderPage();

    const kit = await screen.findByTestId("direct-booking-share-kit");
    expect(kit.textContent).toContain("/v/downtown-grill");

    const openLink = screen.getByRole("link", { name: /open public page/i });
    expect(openLink.getAttribute("href")).toContain("/v/downtown-grill");
    expect(openLink.getAttribute("target")).toBe("_blank");
    expect(openLink.getAttribute("rel")).toBe("noopener noreferrer");

    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining("/v/downtown-grill")
      );
    });
    expect(await screen.findByText(/link copied/i)).toBeDefined();
  });

  it("renders a real SVG QR code preview and downloads it as an SVG file", async () => {
    renderPage();

    const qrImg = (await screen.findByRole("img", {
      name: /qr code for downtown grill/i,
    })) as HTMLImageElement;
    expect(qrImg.src).toContain("data:image/svg+xml;charset=utf-8,");
    expect(mockGenerateQrSvg).toHaveBeenCalledWith(expect.stringContaining("/v/downtown-grill"));

    fireEvent.click(screen.getByRole("button", { name: /download qr \(svg\)/i }));
    expect(mockDownloadQrSvg).toHaveBeenCalledWith(
      expect.stringContaining("<svg"),
      "downtown-grill-booking-qr.svg"
    );
  });

  it("provides a real copyable HTML Reserve button snippet pointing to the venue public URL (no blocked iframe)", async () => {
    renderPage();

    const embedCode = await screen.findByTestId("embed-code");
    expect(embedCode.textContent).toContain("<a");
    expect(embedCode.textContent).toContain('target="_blank"');
    expect(embedCode.textContent).toContain('rel="noopener noreferrer"');
    expect(embedCode.textContent).toContain("/v/downtown-grill");
    expect(embedCode.textContent).toContain("Reserve at Downtown Grill");
    expect(embedCode.textContent).not.toContain("<iframe");
    expect(embedCode.textContent).not.toContain("BookingWidget.init");
    expect(embedCode.textContent).not.toContain("widget.js");

    fireEvent.click(screen.getByRole("button", { name: /copy embed code/i }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("<a"));
    });
    expect(await screen.findByText(/embed code copied/i)).toBeDefined();
  });

  it("escapes HTML special characters in venue names when generating the button snippet", async () => {
    setSidebarVenue(0, {
      name: 'Bistro "Prime" & <script>alert(1)</script> " onload="evil()',
    });
    renderPage();

    const embedCode = await screen.findByTestId("embed-code");
    const text = embedCode.textContent ?? "";
    expect(text).toContain("&amp;");
    expect(text).toContain("&quot;");
    expect(text).toContain("&lt;script&gt;");
    expect(text).not.toContain("<script>");
    expect(text).not.toContain('" onload="');
  });

  it("resets copy confirmation banners when switching venues", async () => {
    const view = renderPage();
    await screen.findByTestId("direct-booking-share-kit");

    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    await screen.findByText(/link copied/i);
    fireEvent.click(screen.getByRole("button", { name: /copy embed code/i }));
    await screen.findByText(/embed code copied/i);

    setSidebarVenue(1);
    view.rerender(<BookingWidgetDemoPage />);

    expect(screen.queryByText(/link copied/i)).toBeNull();
    expect(screen.queryByText(/embed code copied/i)).toBeNull();
    await screen.findByRole("img", { name: /qr code for uptown bistro/i });
  });

  it("removes the Coming Soon banner and legacy 3-icon feature cards", async () => {
    renderPage();
    await screen.findByTestId("booking-widget");

    expect(screen.queryByText(/coming soon/i)).toBeNull();
    expect(screen.queryByText(/preview only/i)).toBeNull();
    expect(screen.queryByText("Real-time Availability")).toBeNull();
    expect(screen.queryByText("10-Minute Hold")).toBeNull();
    expect(screen.queryByText("Instant Confirmation")).toBeNull();
  });

  it("wraps the live preview in VenueThemeScope with the venue's Brand Match theme", async () => {
    renderPage();
    const widget = await screen.findByTestId("booking-widget");
    expect((widget.parentElement as HTMLElement).style.getPropertyValue("--rialto-accent")).toBe(
      "#7a1f3d"
    );
  });

  it("follows the sidebar venue: preview, share URL, and embed snippet update when it changes", async () => {
    const view = renderPage();
    expect((await screen.findByTestId("booking-widget")).textContent).toBe("v-1");
    expect(screen.getByTestId("embed-code").textContent).toContain("/v/downtown-grill");

    setSidebarVenue(1);
    view.rerender(<BookingWidgetDemoPage />);

    expect(screen.getByTestId("booking-widget").textContent).toBe("v-2");
    expect(screen.getByTestId("embed-code").textContent).toContain("/v/uptown-bistro");
    expect(screen.getByTestId("direct-booking-share-kit").textContent).toContain(
      "/v/uptown-bistro"
    );
    await screen.findByRole("img", { name: /qr code for uptown bistro/i });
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
    await screen.findByTestId("segmented-control");

    expect(screen.getByTestId("segment-desktop")).toBeDefined();
    expect(screen.getByTestId("segment-tablet")).toBeDefined();
    expect(screen.getByTestId("segment-mobile")).toBeDefined();
  });

  it("shows ErrorRetryBanner when fetch fails and retries on click", async () => {
    venueCtx.current = {
      ...venueCtx.current,
      selectedVenue: null,
      selectedVenueId: null,
      venuesError: serverError("GET", "/api/v1/venues"),
    };
    renderPage();

    await screen.findByTestId("error-retry-banner");
    expect(screen.getByText("Couldn't load venues.")).toBeDefined();
    expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
    expect(screen.queryByText(/failed: 500/)).toBeNull();

    screen.getByTestId("retry-button").click();
    expect(refetchVenues).toHaveBeenCalledTimes(1);
  });

  it("passes hasOperatingHours and staff audience, and navigates to /availability on set-hours", async () => {
    setSidebarVenue(0, { operatingHours: { monday: { open: "09:00", close: "22:00" } } });
    renderPage();

    const widget = await screen.findByTestId("booking-widget");
    expect(widget.getAttribute("data-audience")).toBe("staff");
    expect(widget.getAttribute("data-has-operating-hours")).toBe("true");

    lastOnSetHours?.();
    expect(mockNavigate).toHaveBeenCalledWith("/availability");
  });
});
