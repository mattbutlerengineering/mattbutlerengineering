import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigV2, VenueTeam } from "@mbe/types";
import { DEMO_WEEK_CONFIG } from "../utils/demo-week.fixture.js";

const read = vi.hoisted(() => ({
  config: null as unknown,
  source: "rows" as "rows" | "empty" | "legacy",
  migrated: false,
  decisions: [] as unknown[] | undefined,
  days: [] as unknown[],
}));
const team = vi.hoisted(() => ({ value: undefined as Partial<VenueTeam> | undefined }));
const venue = vi.hoisted(() => ({
  selectedVenueId: "venue-1" as string | null,
  selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
}));

vi.mock("../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("../components/availability/closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("../hooks/useFloorPlans.js", () => ({
  useVenueFloorPlanSections: () => ({
    data: [{ id: "sec-bar", name: "Bar" }],
    isLoading: false,
    error: null,
  }),
}));
vi.mock("../hooks/useTables.js", () => ({ useTables: () => ({ data: [] }) }));
vi.mock("../hooks/useAvailabilityV2.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAvailabilityConfigV2: () => ({
    data: {
      config: read.config,
      version: 1,
      source: read.source,
      ...(read.migrated ? { migrated: true } : {}),
    },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));
vi.mock("../hooks/useAvailability.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAvailabilityDays: () => ({ data: read.days, isLoading: false, error: null, refetch: vi.fn() }),
  useAvailabilityConfig: () => ({
    data: {
      config: read.config,
      version: 1,
      source: read.source,
      ...(read.migrated ? { migrated: true } : {}),
    },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useSaveAvailabilityConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../hooks/useHolidayDecisions.js", () => ({
  useHolidayDecisions: () => ({
    data: read.decisions,
    isLoading: read.decisions === undefined,
    error: null,
    refetch: vi.fn(),
  }),
  useSetHolidayDecision: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useClearHolidayDecision: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("../components/availability/AvailabilityQuickSetup.js", () => ({
  AvailabilityQuickSetup: () => <section aria-label="Quick setup" />,
}));
vi.mock("../components/availability/AvailabilityHistoryDrawer.js", () => ({
  AvailabilityHistoryDrawer: () => null,
}));
vi.mock("../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => vi.fn() }));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));
vi.mock("../hooks/useVenueTeam.js", () => ({
  useVenueTeam: () => ({ data: team.value, isLoading: false, error: null, refetch: vi.fn() }),
}));
vi.mock("../contexts/VenueContext.js", () => ({ useVenue: () => venue }));
vi.mock("../contexts/venue-context-object.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useOptionalVenue: () => venue,
}));

import { AvailabilityPage } from "./AvailabilityPage.js";
import { apiWrapper, resetFakeApi } from "../components/availability/closure-api-test-helpers.js";

const SCOPE = { openClose: vi.fn(), openPause: vi.fn() };
const underLayout = (
  <Routes>
    <Route element={<Outlet context={SCOPE} />}>
      <Route path="*" element={<AvailabilityPage />} />
    </Route>
  </Routes>
);

function Where() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderPage(url = "/availability?tab=calendar") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Where />
      <ToastProvider>
        <main>{underLayout}</main>
      </ToastProvider>
    </MemoryRouter>,
    { wrapper: apiWrapper() }
  );
}

beforeEach(resetFakeApi);

describe("AvailabilityPage regular-week line", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-04T20:00:00Z") });
    read.config = DEMO_WEEK_CONFIG;
    read.source = "rows";
    read.migrated = false;
    read.decisions = [];
    read.days = [];
    team.value = { viewerRole: "manager" };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(["manager", "host"] as const)("shows a %s the week as one line", (viewerRole) => {
    team.value = { viewerRole };
    renderPage();
    expect(screen.getByText(/^Regular hours: /)).toBeInTheDocument();
  });

  describe("on a phone", () => {
    beforeEach(() => {
      window.matchMedia = vi.fn((query: string) => {
        const max = /\(max-width:\s*(\d+)px\)/.exec(query);
        return {
          media: query,
          matches: max ? 375 <= Number(max[1]) : false,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
      }) as unknown as typeof window.matchMedia;
    });
    afterEach(() => {
      Reflect.deleteProperty(window, "matchMedia");
    });

    it("leaves the line off a Manager's calendar", () => {
      renderPage();
      expect(screen.queryByText(/^Regular hours: /)).not.toBeInTheDocument();
    });

    it("keeps it for a Host", () => {
      team.value = { viewerRole: "host" };
      renderPage();
      expect(screen.getByText(/^Regular hours: /)).toBeInTheDocument();
    });
  });

  it("leaves days on the week in force unmarked once a dated change has taken over (#14493)", () => {
    read.config = {
      ...DEMO_WEEK_CONFIG,
      weeklySchedules: [
        ...DEMO_WEEK_CONFIG.weeklySchedules,
        { id: "next", name: "From October", isDefault: false },
      ],
      dateExceptions: [
        {
          id: "ex-next",
          kind: "use_schedule",
          startsOn: "2026-10-01",
          endsOn: null,
          scheduleId: "next",
          source: "manual",
        },
      ],
    } satisfies AvailabilityConfigV2;
    read.days = [
      {
        serviceDate: "2026-11-06",
        label: "From October",
        scheduleId: "next",
        serviceCount: 1,
        services: [],
        closures: [],
        bookingOpen: { online: true, phone: true, waitlist: true },
      },
    ];
    renderPage("/availability?tab=calendar&view=month");
    expect(screen.getByRole("button", { name: /Friday, November 6/ })).toHaveTextContent(/^6\s*$/);
  });

  it("opens Details to seven weekdays", () => {
    renderPage();
    const toggle = screen.getByRole("button", { name: "Details" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const rows = within(screen.getByRole("list", { name: "Regular hours" })).getAllByRole(
      "listitem"
    );
    expect(rows).toHaveLength(7);
  });

  it("has no Details for a uniform week", () => {
    const uniform: AvailabilityConfigV2 = {
      venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
      weeklySchedules: [{ id: "regular", name: "Regular week", isDefault: true }],
      weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        id: `ss-dinner-${weekday}`,
        weeklyScheduleId: "regular",
        venueServiceId: "vs-dinner",
        weekday,
        opensAt: 1020,
        lastSeatingAt: 1260,
        closesAt: 1380,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online", "phone"],
      })),
      dateExceptions: [],
      availabilityBlocks: [],
      availabilityBlockTables: [],
    };
    read.config = uniform;
    renderPage();
    expect(
      screen.getByText("Regular hours: Dinner 5:00 PM–11:00 PM, last seating 9:00 PM every day")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Details" })).not.toBeInTheDocument();
  });

  it("tells a Manager the next unplanned holiday and takes them to Date exceptions", () => {
    renderPage();
    expect(
      screen.getByText("Thanksgiving is Thu, Nov 26 and isn't planned yet.")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Plan holidays" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/availability/special-dates");
  });

  it("says nothing of a holiday to a Host, or of one decided Open as usual", () => {
    team.value = { viewerRole: "host" };
    const { unmount } = renderPage();
    expect(screen.queryByText(/isn't planned yet/)).not.toBeInTheDocument();
    unmount();
    team.value = { viewerRole: "manager" };
    read.decisions = [
      { serviceDate: "2026-11-26", decision: "open_as_usual", createdAt: "2026-11-04T00:00:00Z" },
    ];
    renderPage();
    expect(screen.queryByText(/Thanksgiving is/)).not.toBeInTheDocument();
  });

  it("shows a regular week saved for a later date before it takes over", () => {
    read.config = {
      ...DEMO_WEEK_CONFIG,
      weeklySchedules: [
        ...DEMO_WEEK_CONFIG.weeklySchedules,
        { id: "next", name: "Winter week", isDefault: false },
      ],
      weeklyScheduleServices: [
        ...DEMO_WEEK_CONFIG.weeklyScheduleServices,
        ...[0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          id: `next-dinner-${weekday}`,
          weeklyScheduleId: "next",
          venueServiceId: "demo-dinner",
          weekday,
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1380,
          seating: { version: 1 as const, interval: 15 },
          bookingTypes: ["online", "phone"] as ("online" | "phone")[],
        })),
      ],
      dateExceptions: [
        {
          id: "ex-next",
          kind: "use_schedule",
          startsOn: "2026-12-01",
          endsOn: null,
          scheduleId: "next",
          source: "manual",
        },
      ],
    };
    renderPage();
    expect(
      screen.getByText("From Dec 1: Dinner 5:00 PM–11:00 PM, last seating 9:00 PM every day")
    ).toBeInTheDocument();
  });
});
