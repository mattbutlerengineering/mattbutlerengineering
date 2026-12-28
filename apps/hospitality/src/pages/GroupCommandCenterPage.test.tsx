import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import type * as ReactRouter from "react-router";
import { axe } from "vitest-axe";
import type { Venue, VenueGroupTonight } from "@mbe/types";
import { GroupCommandCenterPage } from "./GroupCommandCenterPage.js";

const mockNavigate = vi.fn();
const mockSetVenueId = vi.fn();
const mockRefetch = vi.fn(() => Promise.resolve({ error: null }));

vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof ReactRouter>("react-router");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

let mockVenueContext = {
  venues: [] as readonly Venue[],
  selectedVenueId: null as string | null,
  selectedVenue: null as Venue | null,
  setVenueId: mockSetVenueId,
  isLoading: false,
  venuesError: null as Error | null,
  isMultiVenue: false,
  refetchVenues: vi.fn(() => Promise.resolve()),
};

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => mockVenueContext,
}));

let mockGroupTonightResult = {
  data: undefined as VenueGroupTonight | undefined,
  isLoading: false,
  isFetching: false,
  error: null as Error | null,
  refetch: mockRefetch,
};

vi.mock("../hooks/useGroupTonight.js", () => ({
  useGroupTonight: () => mockGroupTonightResult,
}));

const mockDays = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useAvailability.js", () => ({ useAvailabilityDays: mockDays }));

vi.mock("../hooks/useNow.js", () => ({
  useNow: () => new Date("2026-12-25T23:00:00Z"),
}));

const VENUE_ALPHA: Venue = {
  id: "venue-a",
  venueGroupId: "group-1",
  name: "Bistro Alpha",
  slug: "bistro-alpha",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: {
    friday: { open: "17:00", close: "23:00" },
  },
  settings: null,
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

const VENUE_BETA: Venue = {
  id: "venue-b",
  venueGroupId: "group-1",
  name: "Osteria Beta",
  slug: "osteria-beta",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
  operatingHours: {
    friday: { open: "11:00", close: "23:00" },
  },
  settings: null,
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

const TONIGHT_SNAPSHOT: VenueGroupTonight = {
  groupId: "group-1",
  asOf: "2026-12-25T23:00:00Z",
  totals: {
    venueCount: 2,
    bookedCovers: 140,
    seatedCovers: 52,
    completedCovers: 38,
    activeWaitlistCount: 7,
    maxEstimatedWaitMinutes: 35,
    openDepositExposureCents: 15000,
    openDepositCount: 3,
    lostDemandMissesToday: 11,
  },
  venues: [
    {
      venueId: "venue-a",
      name: "Bistro Alpha",
      slug: "bistro-alpha",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      serviceDate: "2026-12-25",
      bookedCovers: 85,
      seatedCovers: 32,
      completedCovers: 28,
      activeWaitlistCount: 5,
      maxEstimatedWaitMinutes: 35,
      openDepositExposureCents: 10000,
      openDepositCount: 2,
      lostDemandMissesToday: 6,
    },
    {
      venueId: "venue-b",
      name: "Osteria Beta",
      slug: "osteria-beta",
      ianaTimezone: "America/Los_Angeles",
      currencyCode: "USD",
      serviceDate: "2026-12-25",
      bookedCovers: 55,
      seatedCovers: 20,
      completedCovers: 10,
      activeWaitlistCount: 2,
      maxEstimatedWaitMinutes: 15,
      openDepositExposureCents: 5000,
      openDepositCount: 1,
      lostDemandMissesToday: 5,
    },
  ],
};

function renderPage(initialEntry = "/group") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <GroupCommandCenterPage />
    </MemoryRouter>
  );
}

describe("GroupCommandCenterPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDays.mockReturnValue({ data: undefined });
    mockVenueContext = {
      venues: [VENUE_ALPHA, VENUE_BETA],
      selectedVenueId: VENUE_ALPHA.id,
      selectedVenue: VENUE_ALPHA,
      setVenueId: mockSetVenueId,
      isLoading: false,
      venuesError: null,
      isMultiVenue: true,
      refetchVenues: vi.fn(() => Promise.resolve()),
    };
    mockGroupTonightResult = {
      data: TONIGHT_SNAPSHOT,
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    };
  });

  it("renders a loading skeleton while fetching initial snapshot", () => {
    mockGroupTonightResult = {
      data: undefined,
      isLoading: true,
      isFetching: true,
      error: null,
      refetch: mockRefetch,
    };

    renderPage();
    expect(screen.getByRole("status", { name: "Loading content" })).toHaveAttribute(
      "aria-busy",
      "true"
    );
  });

  it("renders ErrorRetryBanner on API failure and retries when clicked", async () => {
    mockGroupTonightResult = {
      data: undefined,
      isLoading: false,
      isFetching: false,
      error: new Error("GET /venue-groups/group-1/tonight failed: 500"),
      refetch: mockRefetch,
    };

    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Group overview not loaded.");

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it("shows empty state when the operator has no venue group", () => {
    const standalone: Venue = { ...VENUE_ALPHA, venueGroupId: null };
    mockVenueContext = {
      venues: [standalone],
      selectedVenueId: standalone.id,
      selectedVenue: standalone,
      setVenueId: mockSetVenueId,
      isLoading: false,
      venuesError: null,
      isMultiVenue: false,
      refetchVenues: vi.fn(() => Promise.resolve()),
    };

    renderPage();
    expect(screen.getByText("No venue group yet")).toBeInTheDocument();
  });

  it("renders group totals and live venue cards with their open state", () => {
    renderPage();

    const totalsSection = screen.getByRole("region", { name: "Group totals" });
    expect(within(totalsSection).getByText("140")).toBeInTheDocument();
    expect(within(totalsSection).getByText("52")).toBeInTheDocument();
    expect(within(totalsSection).getByText("38")).toBeInTheDocument();
    expect(within(totalsSection).getByText("7")).toBeInTheDocument();
    expect(within(totalsSection).getByText("$150.00")).toBeInTheDocument();
    expect(within(totalsSection).getByText("3 open deposits")).toBeInTheDocument();
    expect(within(totalsSection).getByText("11")).toBeInTheDocument();

    const alphaCard = screen.getByTestId("group-venue-card-bistro-alpha");
    expect(within(alphaCard).getByText("Bistro Alpha")).toBeInTheDocument();
    expect(within(alphaCard).getByText("Open")).toBeInTheDocument();
    expect(within(alphaCard).getByText("$100.00")).toBeInTheDocument();

    const betaCard = screen.getByTestId("group-venue-card-osteria-beta");
    expect(within(betaCard).getByText("Osteria Beta")).toBeInTheDocument();
    // Its Hosts may close in an emergency; that is a permission, not a closed venue (#14511).
    expect(within(betaCard).queryByText("Emergency close")).toBeNull();
    expect(within(betaCard).getByText("Open")).toBeInTheDocument();
    expect(within(betaCard).getByText("$50.00")).toBeInTheDocument();
  });

  it("shows a venue closed for its service day as Closed (#14440)", () => {
    mockDays.mockImplementation(({ venueId, from }: { venueId: string; from: string }) => ({
      data: venueId === "venue-a" ? [{ serviceDate: from, label: "Closed", closures: [] }] : [],
    }));
    renderPage();

    const alphaCard = screen.getByTestId("group-venue-card-bistro-alpha");
    expect(within(alphaCard).getByText("Closed")).toBeInTheDocument();
    expect(within(alphaCard).queryByText("Open")).toBeNull();
    expect(mockDays).toHaveBeenCalledWith({
      venueId: "venue-a",
      from: "2026-12-25",
      to: "2026-12-25",
    });
  });

  it("shows a venue that closed early tonight as Closed (#14516)", () => {
    mockDays.mockImplementation(({ venueId, from }: { venueId: string; from: string }) => ({
      data:
        venueId === "venue-a"
          ? [
              {
                serviceDate: from,
                label: "Regular",
                closures: [{ ruleId: "r1", targetKind: "venue", from: 1050, to: 2880 }],
                services: [
                  {
                    venueServiceId: "vs1",
                    name: "Dinner",
                    opensAt: 1020,
                    lastSeatingAt: 1320,
                    closesAt: 1380,
                  },
                ],
              },
            ]
          : [],
    }));
    renderPage();

    const alphaCard = screen.getByTestId("group-venue-card-bistro-alpha");
    expect(within(alphaCard).getByText("Closed")).toBeInTheDocument();
  });

  it("displays per-currency deposit totals when group venues use multiple currencies", () => {
    mockGroupTonightResult = {
      ...mockGroupTonightResult,
      data: {
        ...TONIGHT_SNAPSHOT,
        venues: [
          TONIGHT_SNAPSHOT.venues[0]!,
          { ...TONIGHT_SNAPSHOT.venues[1]!, currencyCode: "CAD", openDepositExposureCents: 5000 },
        ],
      },
    };

    renderPage();
    const totalsSection = screen.getByRole("region", { name: "Group totals" });
    expect(within(totalsSection).getByText("$100.00 · CA$50.00")).toBeInTheDocument();
  });

  it("updates VenueContext before navigating on /host, /timeline, and /briefing drill-ins", async () => {
    const callOrder: string[] = [];
    mockSetVenueId.mockImplementation((id: string) => callOrder.push(`setVenueId:${id}`));
    mockNavigate.mockImplementation((path: string) => callOrder.push(`navigate:${path}`));

    renderPage();

    await userEvent.click(screen.getByRole("button", { name: "Host stand — Osteria Beta" }));
    await userEvent.click(screen.getByRole("button", { name: "Timeline — Bistro Alpha" }));
    await userEvent.click(screen.getByRole("button", { name: "Briefing — Osteria Beta" }));

    expect(callOrder).toEqual([
      "setVenueId:venue-b",
      "navigate:/host",
      "setVenueId:venue-a",
      "navigate:/timeline",
      "setVenueId:venue-b",
      "navigate:/briefing",
    ]);
  });

  it("passes axe accessibility checks", async () => {
    const { container } = renderPage();
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});
