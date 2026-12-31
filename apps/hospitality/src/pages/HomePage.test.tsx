/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useLiveAvailability } from "../hooks/useLiveAvailability.js";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type * as ReactRouter from "react-router";
import { HomePage } from "./HomePage.js";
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

const mockNavigate = vi.fn();

vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof ReactRouter>()),
  useNavigate: () => mockNavigate,
}));
import { useAuth } from "@mbe/auth/react";
import { useVenue } from "../contexts/VenueContext.js";
import type { VenueContextValue } from "../contexts/VenueContext.js";
import { useUpdateVenue } from "../hooks/useVenues.js";
import { useVenueTeam } from "../hooks/useVenueTeam.js";
import { useDashboardStatsQuery } from "../hooks/useDashboardStatsQuery.js";
import { useSSEStatus, useSSEEventFeed } from "../hooks/useSSESync.js";
import { useLapsingGuests, useSendWinBack } from "../hooks/useGuests.js";
import React from "react";
import { useLostDemand } from "../hooks/useLostDemand.js";
import { useBookingChannels } from "../hooks/useBookingChannels.js";
import type { Venue, LapsingGuest, LostDemand } from "@mbe/types";

const LOST_DEMAND: LostDemand = {
  venueId: "venue-1",
  from: "2026-10-05",
  to: "2026-11-01",
  total: 0,
  cells: [],
  anyTime: [],
};
import type { DashboardStats } from "../hooks/useDashboardStatsQuery.js";

vi.mock("@mbe/auth/react", () => ({
  useAuth: vi.fn(),
}));

vi.mock("../contexts/VenueContext.js", () => ({ useVenue: vi.fn() }));
vi.mock("../hooks/useVenues.js", () => ({ useUpdateVenue: vi.fn() }));
vi.mock("../hooks/useVenueTeam.js", () => ({ useVenueTeam: vi.fn() }));

vi.mock("../hooks/useDashboardStatsQuery.js", () => ({
  useDashboardStatsQuery: vi.fn(),
}));

vi.mock("../hooks/useSSESync.js", () => ({
  useSSEStatus: vi.fn(),
  useSSEEventFeed: vi.fn(),
  useSSESync: vi.fn(() => ({ reconnect: vi.fn() })),
}));

const tonight = vi.hoisted(() => ({ summary: null as unknown }));
vi.mock("../hooks/useLiveAvailability.js", () => ({ useLiveAvailability: vi.fn() }));
vi.mock("../hooks/useStaffTonight.js", () => ({ useStaffTonight: () => tonight }));
vi.mock("../hooks/useLostDemand.js", () => ({ useLostDemand: vi.fn() }));
vi.mock("../hooks/useBookingChannels.js", () => ({ useBookingChannels: vi.fn() }));

vi.mock("../hooks/useGuests.js", () => ({
  useLapsingGuests: vi.fn(),
  useSendWinBack: vi.fn(),
}));

vi.mock("../components/PageHeader", () => ({
  PageHeader: ({
    title,
    description,
    aside,
  }: {
    title: string;
    description: string;
    aside?: React.ReactNode;
  }) => (
    <div data-testid="page-header">
      <h1>{title}</h1>
      <span>{description}</span>
      {aside}
    </div>
  ),
}));

vi.mock("../components/ErrorRetryBanner", () => ({
  ErrorRetryBanner: ({
    title,
    error,
    details,
    onRetry,
  }: {
    title?: string;
    error: string;
    details?: string;
    onRetry: () => void;
  }) => (
    <div data-testid="error-banner" data-details={details}>
      <strong>{title}</strong>
      <span>{error}</span>
      <button onClick={onRetry}>Retry</button>
    </div>
  ),
}));

vi.mock("../components/dashboard", () => ({
  ReservationList: ({ reservations, isLoading }: any) => (
    <div data-testid="reservation-list" data-loading={isLoading}>
      {reservations.length} reservations
    </div>
  ),
  ActivityFeed: ({ events, isConnected }: any) => (
    <div data-testid="activity-feed" data-connected={isConnected}>
      {events.length} events
    </div>
  ),
  StatRow: ({ stats }: { readonly stats: DashboardStats }) => (
    <div
      data-testid="stat-row"
      data-total={stats.totalReservations}
      data-covers={stats.expectedCovers}
      data-cancellation={stats.cancellationRate}
    >
      stat row
    </div>
  ),
  LapsingGuestsWidget: ({
    guests,
    onSendWinBack,
    autoWinBackEnabled,
    autoWinBackError,
    onToggleAutoWinBack,
  }: {
    guests: readonly LapsingGuest[];
    onSendWinBack: (guestId: string) => void;
    autoWinBackEnabled?: boolean;
    autoWinBackError?: string | null;
    onToggleAutoWinBack?: (enabled: boolean) => void;
  }) => (
    <div
      data-testid="lapsing-guests-widget"
      data-auto-win-back={String(Boolean(autoWinBackEnabled))}
    >
      {autoWinBackError && <div role="alert">{autoWinBackError}</div>}
      {onToggleAutoWinBack && (
        <button
          type="button"
          data-testid="toggle-auto-win-back"
          onClick={() => onToggleAutoWinBack(!autoWinBackEnabled)}
        >
          Toggle auto win-back
        </button>
      )}
      {guests.map((g: LapsingGuest) => (
        <button key={g.guestId} onClick={() => onSendWinBack(g.guestId)}>
          {g.name}
        </button>
      ))}
    </div>
  ),
  TurnedAwayHeatmap: ({ demand }: { demand: LostDemand | null | undefined }) => (
    <div data-testid="turned-away-heatmap" data-total={demand?.total ?? 0} />
  ),
  AddSeatingWhatIf: ({
    demand,
    venueId,
  }: {
    demand: LostDemand | null | undefined;
    venueId: string | null;
  }) => (
    <div data-testid="add-seating-what-if" data-total={demand?.total ?? 0} data-venue={venueId} />
  ),
  OwedRefundsCard: () => null,
  ChannelAttributionWidget: ({ bySource }: { bySource: { direct: number } }) => (
    <div data-testid="channel-attribution-widget" data-direct={bySource.direct} />
  ),
  DepositExposureWidget: ({
    depositAtRiskCount,
    noShowExposureCents,
    currency,
  }: {
    depositAtRiskCount: number;
    noShowExposureCents: number;
    currency: string;
  }) => (
    <div
      data-testid="deposit-exposure-widget"
      data-at-risk={depositAtRiskCount}
      data-exposure-cents={noShowExposureCents}
      data-currency={currency}
    />
  ),
}));

const mockToast = vi.hoisted(() => vi.fn());

vi.mock("@mattbutlerengineering/rialto", () => ({
  useToast: () => ({ toast: mockToast }),
  Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
    <button onClick={onClick}>{children}</button>
  ),
  SkeletonGroup: ({ children, className }: any) => (
    <div role="status" data-testid="skeleton-group" className={className}>
      {children}
    </div>
  ),
  Skeleton: ({ className }: any) => <div data-testid="skeleton" className={className} />,
  NeonSign: ({ state, "aria-label": label }: { state: string; "aria-label": string }) => (
    <div role="img" aria-label={label} data-state={state} />
  ),
}));

/** Every day 17:00–22:00 in Los Angeles; PDT (UTC−7) on the fixture dates. */
const EVENING_SERVICE = { open: "17:00", close: "22:00" } as const;
const VENUE: Venue = {
  id: "venue-1",
  venueGroupId: null,
  name: "Fixture Bistro",
  slug: "fixture-bistro",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
  operatingHours: {
    monday: EVENING_SERVICE,
    tuesday: EVENING_SERVICE,
    wednesday: EVENING_SERVICE,
    thursday: EVENING_SERVICE,
    friday: EVENING_SERVICE,
    saturday: EVENING_SERVICE,
    sunday: EVENING_SERVICE,
  },
  settings: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

/** Monday 2026-08-31 in Los Angeles, as UTC instants. */
const MON_10_00_PDT = "2026-08-31T17:00:00Z";
const MON_16_59_30_PDT = "2026-08-31T23:59:30Z";
const MON_19_00_PDT = "2026-09-01T02:00:00Z";

/** Fully typed VenueContextValue for the useVenue mock — no casts. */
const venueContextValue = (selectedVenue: Venue | null): VenueContextValue => ({
  venues: selectedVenue ? [selectedVenue] : [],
  selectedVenueId: selectedVenue?.id ?? null,
  selectedVenue,
  setVenueId: vi.fn(),
  isLoading: false,
  venuesError: null,
  isMultiVenue: false,
  refetchVenues: vi.fn(async () => {}),
});

describe("HomePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(useVenue).mockReturnValue(venueContextValue(null));
    vi.mocked(useUpdateVenue).mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
    } as any);
    vi.mocked(useVenueTeam).mockReturnValue({
      data: { viewerRole: "manager" },
    } as any);

    vi.mocked(useAuth).mockReturnValue({
      user: { name: "Matt" },
      accessToken: "token",
    } as any);

    vi.mocked(useSSEStatus).mockReturnValue({
      isConnected: true,
      error: null,
    });

    vi.mocked(useSSEEventFeed).mockReturnValue([]);

    vi.mocked(useDashboardStatsQuery).mockReturnValue({
      reservations: [],
      stats: {
        totalReservations: 5,
        expectedCovers: 20,
        upcomingCount: 3,
        cancellationRate: 10,
        cancellationTrend: "neutral",
        waitlistCount: 0,
        longestWaitMinutes: 0,
        depositAtRiskCount: 2,
        noShowExposureCents: 4500,
      },
      isLoading: false,
      error: null,
      failedReads: [],
      refetch: vi.fn(),
    });

    vi.mocked(useLapsingGuests).mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    vi.mocked(useSendWinBack).mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
      isSuccess: false,
      isError: false,
      error: null,
    });

    vi.mocked(useLostDemand).mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      isPlaceholderData: false,
      refetch: vi.fn(),
    });
    vi.mocked(useBookingChannels).mockReturnValue({
      data: undefined,
      error: null,
      refetch: vi.fn(),
    });
  });

  const renderPage = () =>
    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    );

  it.each([
    ["manager", true],
    ["host", false],
  ] as const)("a %s is offered the floor plans: %s (#14937)", (viewerRole, offered) => {
    vi.mocked(useVenueTeam).mockReturnValue({
      ...vi.mocked(useVenueTeam)(),
      data: { viewerRole } as any,
    });
    renderPage();
    expect(screen.queryByRole("button", { name: "View floor plans" }) !== null).toBe(offered);
  });

  it("keeps availability live while the page stays open (#14966)", () => {
    vi.mocked(useLiveAvailability).mockClear();
    renderPage();
    expect(useLiveAvailability).toHaveBeenCalled();
  });

  it("renders the dashboard page header with user name", () => {
    renderPage();
    expect(screen.getByText("Dashboard")).toBeDefined();
    expect(screen.getByText("Welcome back, Matt")).toBeDefined();
  });

  it("renders welcome message without name if user has no name", () => {
    vi.mocked(useAuth).mockReturnValue({
      user: { name: undefined },
      accessToken: "token",
    } as any);

    renderPage();
    expect(screen.getByText("Welcome back")).toBeDefined();
  });

  it("renders the stat row with dashboard metrics when not loading", () => {
    renderPage();
    const statRow = screen.getByTestId("stat-row");
    expect(statRow.getAttribute("data-total")).toBe("5");
    expect(statRow.getAttribute("data-covers")).toBe("20");
    expect(statRow.getAttribute("data-cancellation")).toBe("10");
  });

  it("renders loading skeletons when stats are loading", () => {
    vi.mocked(useDashboardStatsQuery).mockReturnValue({
      reservations: [],
      stats: {
        totalReservations: 0,
        expectedCovers: 0,
        upcomingCount: 0,
        cancellationRate: 0,
        cancellationTrend: "neutral",
        waitlistCount: 0,
        longestWaitMinutes: 0,
        depositAtRiskCount: 0,
        noShowExposureCents: 0,
      },
      isLoading: true,
      error: null,
      failedReads: [],
      refetch: vi.fn(),
    });

    renderPage();
    const skeletons = screen.getAllByTestId("skeleton");
    expect(skeletons.length).toBe(4);
    expect(screen.getByTestId("skeleton-group")).toContainElement(skeletons[0]!);
    expect(screen.queryByTestId("stat-row")).toBeNull();
  });

  it("renders error banner when there is an error", () => {
    vi.mocked(useDashboardStatsQuery).mockReturnValue({
      reservations: [],
      stats: {
        totalReservations: 0,
        expectedCovers: 0,
        upcomingCount: 0,
        cancellationRate: 0,
        cancellationTrend: "neutral",
        waitlistCount: 0,
        longestWaitMinutes: 0,
        depositAtRiskCount: 0,
        noShowExposureCents: 0,
      },
      isLoading: false,
      error: serverError("GET", "/api/v1/reservations"),
      failedReads: [],
      refetch: vi.fn(),
    });

    renderPage();
    const banner = screen.getByTestId("error-banner");
    expect(screen.getByText("Couldn't load the dashboard.")).toBeDefined();
    expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
    // The raw request line is offered only behind "Show details", never as the body.
    expect(screen.queryByText(/failed: 500/)).toBeNull();
    expect(banner.getAttribute("data-details")).toBe(
      "GET /api/v1/reservations failed: 500 Internal Server Error"
    );
  });

  it("offers a retry for a failed waitlist or deposits read, and shows no zero deposits (#14663)", () => {
    const retry = vi.fn();
    const current = vi.mocked(useDashboardStatsQuery)();
    vi.mocked(useDashboardStatsQuery).mockReturnValue({
      ...current,
      stats: {
        ...current.stats,
        waitlistCount: null,
        longestWaitMinutes: null,
        depositAtRiskCount: null,
        noShowExposureCents: null,
      },
      failedReads: [
        { read: "waitlist", error: new Error("offline"), retry },
        { read: "deposits", error: new Error("offline"), retry },
      ],
    });
    renderPage();

    expect(screen.getByText("Couldn't load the waitlist.")).toBeDefined();
    expect(screen.getByText("Couldn't load deposits.")).toBeDefined();
    expect(screen.queryByTestId("deposit-exposure-widget")).toBeNull();
    expect(screen.getByTestId("stat-row")).toBeDefined();
  });

  it("hides the stats, reservation list and deposit widget when the dashboard failed to load (#11239)", () => {
    vi.mocked(useDashboardStatsQuery).mockReturnValue({
      reservations: [],
      stats: {
        totalReservations: 0,
        expectedCovers: 0,
        upcomingCount: 0,
        cancellationRate: 0,
        cancellationTrend: "neutral",
        waitlistCount: 0,
        longestWaitMinutes: 0,
        depositAtRiskCount: 0,
        noShowExposureCents: 0,
      },
      isLoading: false,
      error: serverError("GET", "/api/v1/reservations"),
      failedReads: [],
      refetch: vi.fn(),
    });

    renderPage();
    expect(screen.getByTestId("error-banner")).toBeDefined();
    expect(screen.queryByTestId("stat-row")).toBeNull();
    expect(screen.queryByTestId("reservation-list")).toBeNull();
    expect(screen.queryByTestId("deposit-exposure-widget")).toBeNull();
  });

  it("keeps the last loaded stats and list beside the banner when a refetch fails (#11239)", () => {
    const current = vi.mocked(useDashboardStatsQuery)();
    vi.mocked(useDashboardStatsQuery).mockReturnValue({
      ...current,
      reservations: [{ id: "r1" }] as never,
      isLoading: false,
      error: serverError("GET", "/api/v1/reservations"),
      refetch: vi.fn(),
    });

    renderPage();
    expect(screen.getByTestId("error-banner")).toBeDefined();
    expect(screen.getByTestId("stat-row")).toBeDefined();
    expect(screen.getByTestId("reservation-list")).toBeDefined();
  });

  it("does not render error banner when there is no error", () => {
    renderPage();
    expect(screen.queryByTestId("error-banner")).toBeNull();
  });

  it("renders action buttons", () => {
    renderPage();
    expect(screen.getByText("Walk-in")).toBeDefined();
    expect(screen.getByText("View floor plans")).toBeDefined();
    expect(screen.getByText("Guest Lookup")).toBeDefined();
    expect(screen.getByText("Booking Widget")).toBeDefined();
  });

  it("renders ReservationList and ActivityFeed", () => {
    renderPage();
    expect(screen.getByTestId("reservation-list")).toBeDefined();
    expect(screen.getByTestId("activity-feed")).toBeDefined();
  });

  it("renders DepositExposureWidget with stats and venue currency when not loading", () => {
    vi.mocked(useVenue).mockReturnValue(venueContextValue(VENUE));

    renderPage();
    const widget = screen.getByTestId("deposit-exposure-widget");
    expect(widget.getAttribute("data-at-risk")).toBe("2");
    expect(widget.getAttribute("data-exposure-cents")).toBe("4500");
    expect(widget.getAttribute("data-currency")).toBe("USD");
  });

  it("defaults DepositExposureWidget currency to USD when no venue is selected", () => {
    renderPage();
    const widget = screen.getByTestId("deposit-exposure-widget");
    expect(widget.getAttribute("data-currency")).toBe("USD");
  });

  it("hides DepositExposureWidget while stats are loading", () => {
    vi.mocked(useDashboardStatsQuery).mockReturnValue({
      reservations: [],
      stats: {
        totalReservations: 0,
        expectedCovers: 0,
        upcomingCount: 0,
        cancellationRate: 0,
        cancellationTrend: "neutral",
        waitlistCount: 0,
        longestWaitMinutes: 0,
        depositAtRiskCount: 0,
        noShowExposureCents: 0,
      },
      isLoading: true,
      error: null,
      failedReads: [],
      refetch: vi.fn(),
    });

    renderPage();
    expect(screen.queryByTestId("deposit-exposure-widget")).toBeNull();
  });

  it("renders LapsingGuestsWidget fed by useLapsingGuests", () => {
    const guest: LapsingGuest = {
      guestId: "g-1",
      name: "Jane Doe",
      email: "jane@example.com",
      phone: null,
      communicationPreference: "both",
      avgFrequencyDays: 7,
      daysSinceLastVisit: 21,
      canReceiveWinBack: true,
      daysOverdue: 7,
    };
    vi.mocked(useLapsingGuests).mockReturnValue({
      data: [guest],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();
    const widget = screen.getByTestId("lapsing-guests-widget");
    expect(widget).toBeDefined();
    expect(screen.getByText("Jane Doe")).toBeDefined();
  });

  /** Shows Jane and Bob, then presses their win-back buttons in turn, one answer each. */
  const pressWinBacks = async (answers: ReadonlyArray<() => Promise<{ sent: boolean }>>) => {
    vi.mocked(useVenue).mockReturnValue(venueContextValue(VENUE));
    vi.mocked(useLapsingGuests).mockReturnValue({
      data: [
        { guestId: "g-1", name: "Jane Doe" } as LapsingGuest,
        { guestId: "g-2", name: "Bob Ray" } as LapsingGuest,
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    const mutateAsync = vi.fn<(guestId: string) => Promise<{ sent: boolean }>>();
    for (const answer of answers) mutateAsync.mockImplementationOnce(answer);
    vi.mocked(useSendWinBack).mockReturnValue({
      ...vi.mocked(useSendWinBack)(),
      mutateAsync,
    });
    const view = renderPage();
    await act(async () => {
      for (const name of ["Jane Doe", "Bob Ray"].slice(0, answers.length)) {
        fireEvent.click(screen.getByText(name));
      }
    });
    return { ...view, mutateAsync };
  };

  describe("a refused or failed win-back send (#8041)", () => {
    const failWith = (
      statusCode: number,
      problemDetails: Partial<{
        detail: string;
        code: string;
      }>
    ) =>
      pressWinBacks([
        () =>
          Promise.reject(
            Object.assign(new Error("request failed"), { statusCode, problemDetails })
          ),
      ]);

    it("shows the server's reason when the cooldown refuses the send", async () => {
      await failWith(409, {
        detail:
          "Alice was sent a win-back message on 2026-10-30T09:00:01.000Z. Nothing was sent now.",
      });

      const banner = screen.getByTestId("error-banner");
      expect(banner.textContent).toContain("Couldn't send a win-back to Jane Doe.");
      expect(banner.textContent).toContain("Nothing was sent now.");
    });

    it("says in the Host's language that the guest is already booked (#14398)", async () => {
      await failWith(409, { code: "guest-booked", detail: "server sentence" });

      const banner = screen.getByTestId("error-banner");
      expect(banner.textContent).toContain("Couldn't send a win-back to Jane Doe.");
      expect(banner.textContent).toContain("This guest already has an upcoming booking.");
      expect(banner.textContent).not.toContain("server sentence");
    });

    it.each([
      [
        "a message went out this week",
        409,
        "win-back-sent-recently",
        "They were sent a win-back within the last week. Another can go out a week after it.",
      ],
      [
        "one was tried this week and never confirmed",
        409,
        "win-back-tried-recently",
        "A win-back was tried within the last week and may not have gone out. Another can go out a week after it.",
      ],
      [
        "the provider said no",
        424,
        "win-back-rejected",
        "The message was rejected, so nothing was sent. You can try again.",
      ],
      [
        "sending isn't set up",
        424,
        "win-back-unavailable",
        "Email sending isn't set up here, so nothing was sent. Contact the guest another way.",
      ],
    ])("says in the Host's own words that %s (#15125)", async (_case, status, code, words) => {
      await failWith(status, {
        detail: "server sentence",
        code,
      });

      const banner = screen.getByTestId("error-banner");
      expect(banner).toHaveTextContent(words);
      expect(banner).not.toHaveTextContent("server sentence");
    });

    it("shows the server's reason when the provider rejected the send", async () => {
      await failWith(424, {
        detail: "The email provider rejected the win-back message. Nothing was sent.",
      });

      expect(screen.getByTestId("error-banner").textContent).toContain(
        "The email provider rejected the win-back message."
      );
    });

    it("says it could not CONFIRM, not that it failed, when the server never answered cleanly", async () => {
      await failWith(502, { detail: "Bad Gateway" });

      const banner = screen.getByTestId("error-banner");
      expect(banner.textContent).toContain("Couldn't confirm the win-back to Jane Doe.");
      expect(banner.textContent).toContain("may or may not have reached the guest");
      expect(banner.textContent).not.toContain("Bad Gateway");
      expect(banner.textContent).not.toContain("Couldn't send");
    });

    it("says it could not confirm after a 500 too: the provider may have accepted the send", async () => {
      await failWith(500, { detail: "Internal Server Error" });

      expect(screen.getByTestId("error-banner").textContent).toContain(
        "Couldn't confirm the win-back to Jane Doe."
      );
    });

    it("says nothing was sent, in the house sentence, for another definite refusal", async () => {
      await failWith(403, { detail: "Forbidden" });

      const banner = screen.getByTestId("error-banner");
      expect(banner.textContent).toContain("Couldn't send a win-back to Jane Doe.");
      expect(banner.textContent).not.toContain("Couldn't confirm");
    });

    it("shows no banner when the send has not failed", () => {
      renderPage();
      expect(screen.queryByTestId("error-banner")).toBeNull();
    });
  });

  it("keeps the lapsing guests on screen when a later read fails (#15185)", () => {
    vi.mocked(useLapsingGuests).mockReturnValue({
      data: [{ guestId: "g-1", name: "Jane Doe" } as LapsingGuest],
      isLoading: false,
      error: new Error("boom"),
      refetch: vi.fn(),
    });

    renderPage();
    expect(screen.getByTestId("error-banner").textContent).toContain(
      "Couldn't load lapsing guests."
    );
    expect(screen.getByTestId("lapsing-guests-widget").textContent).toContain("Jane Doe");
  });

  it("shows an actionable error with retry when the lapsing-guests query fails", () => {
    const refetch = vi.fn();
    vi.mocked(useLapsingGuests).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("boom"),
      refetch,
    });

    renderPage();
    const banner = screen.getByTestId("error-banner");
    expect(banner.textContent).toContain("Couldn't load lapsing guests.");
    expect(screen.queryByTestId("lapsing-guests-widget")).toBeNull();
    fireEvent.click(screen.getByText("Retry"));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("feeds the turned-away heatmap from useLostDemand for the selected venue", () => {
    vi.mocked(useVenue).mockReturnValue(venueContextValue(VENUE));
    vi.mocked(useLostDemand).mockReturnValue({
      data: { ...LOST_DEMAND, total: 9 },
      isLoading: false,
      error: null,
      isPlaceholderData: false,
      refetch: vi.fn(),
    });

    renderPage();

    expect(useLostDemand).toHaveBeenCalledWith({ venueId: "venue-1" });
    expect(screen.getByTestId("turned-away-heatmap").getAttribute("data-total")).toBe("9");
    // The what-if reads the same data, beside the heatmap.
    expect(screen.getByTestId("add-seating-what-if").getAttribute("data-total")).toBe("9");
  });

  it("shows the channel mix for the selected venue once it has loaded", () => {
    vi.mocked(useVenue).mockReturnValue(venueContextValue(VENUE));
    vi.mocked(useBookingChannels).mockReturnValue({
      data: {
        date: "2026-08-31",
        venueId: "venue-1",
        bySource: { direct: 7 },
      } as never,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(useBookingChannels).toHaveBeenCalledWith({ venueId: "venue-1" });
    expect(screen.getByTestId("channel-attribution-widget").getAttribute("data-direct")).toBe("7");
  });

  it("renders no channel card before the channel mix arrives", () => {
    renderPage();

    expect(screen.queryByTestId("channel-attribution-widget")).toBeNull();
  });

  it("shows an actionable error with retry when the channel query fails", () => {
    const refetch = vi.fn();
    vi.mocked(useBookingChannels).mockReturnValue({
      data: undefined,
      error: new Error("boom"),
      refetch,
    });

    renderPage();

    expect(screen.getByTestId("error-banner").textContent).toContain(
      "Couldn’t load booking channels"
    );
    expect(screen.queryByTestId("channel-attribution-widget")).toBeNull();
    fireEvent.click(screen.getByText("Retry"));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("shows an actionable error with retry when the turned-away query fails", () => {
    const refetch = vi.fn();
    vi.mocked(useLostDemand).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("boom"),
      isPlaceholderData: false,
      refetch,
    });

    renderPage();

    expect(screen.getByTestId("error-banner").textContent).toContain(
      "Couldn't load turned-away searches."
    );
    expect(screen.queryByTestId("turned-away-heatmap")).toBeNull();
    expect(screen.queryByTestId("add-seating-what-if")).toBeNull();
    fireEvent.click(screen.getByText("Retry"));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("replaces the lapsing-guests error banner with the widget once a retry succeeds", () => {
    vi.mocked(useLapsingGuests).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("boom"),
      refetch: vi.fn(),
    });
    const { rerender } = renderPage();
    expect(screen.getByTestId("error-banner")).toBeDefined();

    vi.mocked(useLapsingGuests).mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    rerender(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    );
    expect(screen.queryByTestId("error-banner")).toBeNull();
    expect(screen.getByTestId("lapsing-guests-widget")).toBeDefined();
  });

  it("sends a win-back message via useSendWinBack when the widget button is clicked", () => {
    const guest: LapsingGuest = {
      guestId: "g-1",
      name: "Jane Doe",
      email: "jane@example.com",
      phone: null,
      communicationPreference: "both",
      avgFrequencyDays: 7,
      daysSinceLastVisit: 21,
      canReceiveWinBack: true,
      daysOverdue: 7,
    };
    vi.mocked(useLapsingGuests).mockReturnValue({
      data: [guest],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    const mutateAsync = vi.fn(() => new Promise<{ sent: boolean }>(() => {}));
    vi.mocked(useSendWinBack).mockReturnValue({
      mutate: vi.fn(),
      mutateAsync,
      isPending: false,
      isSuccess: false,
      isError: false,
      error: null,
    });

    renderPage();
    fireEvent.click(screen.getByText("Jane Doe"));
    // A double click is one message: the second would be refused although the first went out.
    fireEvent.click(screen.getByText("Jane Doe"));
    expect(mutateAsync.mock.calls).toEqual([["g-1"]]);
  });

  describe("what a win-back press tells staff (#14940)", () => {
    it("confirms a message that went out", async () => {
      await pressWinBacks([() => Promise.resolve({ sent: true })]);
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Win-back sent to Jane Doe", variant: "success" })
      );
      expect(screen.queryByTestId("error-banner")).toBeNull();
    });

    it("says so when nothing was sent, until the venue changes", async () => {
      const { rerender } = await pressWinBacks([() => Promise.resolve({ sent: false })]);
      expect(mockToast).not.toHaveBeenCalled();
      const banner = screen.getByTestId("error-banner");
      expect(banner).toHaveTextContent("Couldn't send a win-back to Jane Doe.");
      expect(banner).toHaveTextContent("contact preferences");

      vi.mocked(useVenue).mockReturnValue(venueContextValue({ ...VENUE, id: "venue-2" }));
      rerender(
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      );
      expect(screen.queryByTestId("error-banner")).toBeNull();
    });

    it("can be pressed again after a failed send, which clears what it said", async () => {
      const { mutateAsync } = await pressWinBacks([() => Promise.reject(new Error("offline"))]);
      expect(screen.getByTestId("error-banner")).toHaveTextContent("Jane Doe");

      mutateAsync.mockResolvedValueOnce({ sent: true });
      await act(async () => {
        fireEvent.click(screen.getByText("Jane Doe"));
      });
      expect(mutateAsync).toHaveBeenCalledTimes(2);
      expect(screen.queryByTestId("error-banner")).toBeNull();
    });

    it("keeps one guest's failure when another guest's message goes out after it", async () => {
      let failJane = (_: Error) => {};
      await pressWinBacks([
        () => new Promise((_, reject) => (failJane = reject)),
        () => Promise.resolve({ sent: true }),
      ]);
      await act(async () => failJane(new Error("offline")));

      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Win-back sent to Bob Ray" })
      );
      expect(screen.getByTestId("error-banner")).toHaveTextContent("Jane Doe");
    });

    it("names every guest nothing was sent to", async () => {
      const unsent = () => Promise.resolve({ sent: false });
      await pressWinBacks([unsent, unsent]);
      const banners = screen.getAllByTestId("error-banner").map((b) => b.textContent);
      expect(banners).toEqual([
        expect.stringContaining("Jane Doe"),
        expect.stringContaining("Bob Ray"),
      ]);
    });
  });

  it("ActivityFeed receives isConnected status", () => {
    renderPage();
    const feed = screen.getByTestId("activity-feed");
    expect(feed.getAttribute("data-connected")).toBe("true");
  });

  it("ActivityFeed shows events from SSE feed", () => {
    vi.mocked(useSSEEventFeed).mockReturnValue([
      {
        type: "reservation:created",
        venueId: "v1",
        timestamp: new Date().toISOString(),
        data: { id: "r1" } as any,
      },
    ]);
    renderPage();
    expect(screen.getByText("1 events")).toBeDefined();
  });

  it("navigation buttons call navigate with correct paths", () => {
    renderPage();

    fireEvent.click(screen.getByText("Walk-in"));
    fireEvent.click(screen.getByText("View floor plans"));
    fireEvent.click(screen.getByText("Guest Lookup"));
    fireEvent.click(screen.getByText("Booking Widget"));

    // Walk-in carries the URL intent the Timeline consumes (ux.md Flow 5): today's grid, dialog open.
    expect(mockNavigate.mock.calls.map((call) => call[0])).toEqual([
      "/timeline?walkin=true",
      "/availability/floor-plans",
      "/guests",
      "/booking-widget",
    ]);
  });

  describe("neon sign in the header aside", () => {
    const selectVenue = (overrides: Partial<Venue> = {}) => {
      vi.mocked(useVenue).mockReturnValue(venueContextValue({ ...VENUE, ...overrides }));
    };

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("renders an open sign inside the header while the venue is trading", () => {
      vi.setSystemTime(new Date(MON_19_00_PDT));
      selectVenue();

      renderPage();

      const sign = screen.getByRole("img", { name: "Open until 10:00 PM" });
      expect(sign.getAttribute("data-state")).toBe("open");
      expect(screen.getByTestId("page-header").contains(sign)).toBe(true);
      expect(screen.getByRole("heading", { name: "Dashboard" })).toBeDefined();
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.queryByRole("meter")).toBeNull();
    });

    it("renders an opening-soon sign inside the lead window before opening", () => {
      vi.setSystemTime(new Date(MON_16_59_30_PDT));
      selectVenue();

      renderPage();

      const sign = screen.getByRole("img", { name: "Opens at 5:00 PM" });
      expect(sign.getAttribute("data-state")).toBe("opening-soon");
    });

    it("renders a closed sign naming today's opening time", () => {
      vi.setSystemTime(new Date(MON_10_00_PDT));
      selectVenue();

      renderPage();

      const sign = screen.getByRole("img", { name: "Closed, opens at 5:00 PM" });
      expect(sign.getAttribute("data-state")).toBe("closed");
    });

    it("renders an unset sign when the venue has no regular week", () => {
      vi.setSystemTime(new Date(MON_19_00_PDT));
      selectVenue({ operatingHours: null });

      renderPage();

      const sign = screen.getByRole("img", { name: "No regular hours set" });
      expect(sign.getAttribute("data-state")).toBe("unset");
    });

    it("renders no sign and today's header when no venue is selected", () => {
      vi.setSystemTime(new Date(MON_19_00_PDT));

      renderPage();

      expect(screen.queryByRole("img")).toBeNull();
      expect(screen.getByRole("heading", { name: "Dashboard" })).toBeDefined();
      expect(screen.getByText("Welcome back, Matt")).toBeDefined();
    });

    it("renders no sign when the venue's timezone is unusable", () => {
      vi.setSystemTime(new Date(MON_19_00_PDT));
      selectVenue({ ianaTimezone: "Mars/Olympus" });

      renderPage();

      expect(screen.queryByRole("img")).toBeNull();
    });

    it("reads closed on a day the venue has closed, whatever its weekly hours (#14440)", () => {
      vi.setSystemTime(new Date(MON_19_00_PDT));
      selectVenue();
      tonight.summary = { label: "Closed", closures: [] };
      try {
        renderPage();
        const sign = screen.getByRole("img", { name: "Closed today" });
        expect(sign.getAttribute("data-state")).toBe("closed");
      } finally {
        tonight.summary = null;
      }
    });

    it("re-derives the state on the minute tick without a reload", () => {
      vi.setSystemTime(new Date(MON_16_59_30_PDT));
      selectVenue();

      renderPage();
      expect(screen.getByRole("img").getAttribute("data-state")).toBe("opening-soon");

      act(() => {
        vi.advanceTimersByTime(60_000);
      });

      const sign = screen.getByRole("img", { name: "Open until 10:00 PM" });
      expect(sign.getAttribute("data-state")).toBe("open");
    });
  });

  describe("auto win-back toggle feedback (ADR-057, #12879)", () => {
    it("sends top-level autoWinBackEnabled and shows a success toast when saved", async () => {
      const mutateAsync = vi.fn().mockResolvedValue(VENUE);
      vi.mocked(useUpdateVenue).mockReturnValue({
        mutate: vi.fn(),
        mutateAsync,
        isPending: false,
      } as any);
      vi.mocked(useVenue).mockReturnValue(venueContextValue(VENUE));

      render(
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      );

      await act(async () => {
        fireEvent.click(screen.getByTestId("toggle-auto-win-back"));
      });

      expect(mutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        data: { autoWinBackEnabled: true },
      });
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Auto win-back updated", variant: "success" })
      );
    });

    it("surfaces an error alert when the auto win-back toggle fails", async () => {
      const mutateAsync = vi.fn().mockRejectedValue(serverError("PATCH", "/api/v1/venues/venue-1"));
      vi.mocked(useUpdateVenue).mockReturnValue({
        mutate: vi.fn(),
        mutateAsync,
        isPending: false,
      } as any);
      vi.mocked(useVenue).mockReturnValue(venueContextValue(VENUE));

      render(
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      );

      await act(async () => {
        fireEvent.click(screen.getByTestId("toggle-auto-win-back"));
      });

      expect(screen.getByRole("alert")).toHaveTextContent(ERROR_COPY.serverError.detail);
    });
  });
});
