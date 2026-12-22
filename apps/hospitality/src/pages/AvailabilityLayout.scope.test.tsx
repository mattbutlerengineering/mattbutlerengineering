import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { I18nextProvider } from "react-i18next";
import type { AvailabilityConfigV2, AvailabilityConfigV2State } from "@mbe/types";
import { useAvailabilityScope } from "../hooks/useAvailabilityScope.js";
import enUS from "../i18n/catalogs/en-US.json";
import frCA from "../i18n/catalogs/fr-CA.json";
import { localeRuntime } from "../i18n/runtime.js";
import { AvailabilityLayout } from "./AvailabilityLayout.js";

/* The four states of the config read, as a child route is handed them (#11331). */

const venue = vi.hoisted(() => ({
  selectedVenueId: "venue-1" as string | null,
  selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles" } as {
    id: string;
    ianaTimezone: string;
  } | null,
}));
const config = vi.hoisted(() => ({
  data: undefined as unknown,
  error: null as Error | null,
  opened: vi.fn(),
}));

vi.mock("../contexts/VenueContext.js", () => ({ useVenue: () => venue }));
vi.mock("../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: () => {
    useEffect(() => config.opened(), []);
    return { data: config.data, isLoading: false, error: config.error, refetch: vi.fn() };
  },
}));
vi.mock("../hooks/useAvailability.js", () => ({
  useAvailabilityConfig: () => {
    useEffect(() => config.opened(), []);
    return { data: config.data, isLoading: false, error: config.error, refetch: vi.fn() };
  },
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../hooks/useIsManager.js", () => ({
  useManagerAccess: () => ({ isManager: true, isPending: false }),
}));
vi.mock("../hooks/useFloorPlans.js", () => ({ useFloorPlans: () => ({ data: undefined }) }));

// Every day: one Dinner service 17:00 to 02:00 (past midnight).
const OVERNIGHT: AvailabilityConfigV2 = {
  venueServices: [{ id: "v1", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "s1", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `ss-${weekday}`,
    weeklyScheduleId: "s1",
    venueServiceId: "v1",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1380,
    closesAt: 1560,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online", "phone"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const STATE: AvailabilityConfigV2State = { config: OVERNIGHT, version: 7, source: "rows" };

/** A child route that prints the read it was given. */
function ReadProbe() {
  const scope = useAvailabilityScope();
  const read = {
    load: scope.load,
    venueId: scope.venueId,
    today: scope.today,
    serviceDate: scope.serviceDate,
    version: scope.state?.version ?? null,
    loadError: scope.loadError,
    refreshError: scope.refreshError,
  };
  return <pre data-testid="read">{JSON.stringify(read)}</pre>;
}

function renderLayout() {
  const router = createMemoryRouter(
    [
      {
        path: "availability",
        element: <AvailabilityLayout />,
        children: [
          { path: "closures", element: <ReadProbe /> },
          { path: "hours", element: <ReadProbe /> },
        ],
      },
    ],
    { initialEntries: ["/availability/closures"] }
  );
  render(
    <I18nextProvider i18n={localeRuntime.i18n}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </I18nextProvider>
  );
  return router;
}

const read = () => JSON.parse(screen.getByTestId("read").textContent ?? "") as unknown;

describe("AvailabilityLayout's read of the config", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 08:00 UTC on Oct 29 is 01:00 in Los Angeles, with the 28th's dinner still running.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-29T08:00:00Z") });
    venue.selectedVenueId = "venue-1";
    venue.selectedVenue = { id: "venue-1", ianaTimezone: "America/Los_Angeles" };
    config.data = STATE;
    config.error = null;
  });

  afterEach(async () => {
    vi.useRealTimers();
    await act(() => localeRuntime.i18n.changeLanguage("en-US"));
  });

  it("says no venue, and carries nothing of a config", () => {
    venue.selectedVenueId = null;
    venue.selectedVenue = null;
    config.data = undefined;
    renderLayout();
    expect(read()).toMatchObject({
      load: "noVenue",
      venueId: null,
      serviceDate: null,
      version: null,
      loadError: null,
      refreshError: null,
    });
  });

  it("says loading until the config first answers", () => {
    config.data = undefined;
    renderLayout();
    expect(read()).toEqual({
      load: "loading",
      venueId: "venue-1",
      today: "2026-10-29",
      serviceDate: null,
      version: null,
      loadError: null,
      refreshError: null,
    });
  });

  it("says failed, with why, when a request failed with no config on hand", () => {
    config.data = undefined;
    config.error = new Error("503");
    renderLayout();
    expect(read()).toMatchObject({
      load: "error",
      venueId: "venue-1",
      serviceDate: null,
      version: null,
      loadError: expect.stringMatching(/\w+ \w+/),
      refreshError: null,
    });
  });

  it("says failed for hours nobody can read, and keeps what it was sent", () => {
    config.data = { ...STATE, source: "unreadable" };
    renderLayout();
    expect(read()).toMatchObject({ load: "error", version: 7, loadError: null });
  });

  it("says ready, with the calendar date and the service date still running", () => {
    renderLayout();
    expect(read()).toEqual({
      load: "ready",
      venueId: "venue-1",
      today: "2026-10-29",
      serviceDate: "2026-10-28",
      version: 7,
      loadError: null,
      refreshError: null,
    });
  });

  it("stays ready when a refresh fails over a config on hand, and says why", () => {
    config.error = new Error("503");
    renderLayout();
    expect(read()).toMatchObject({
      load: "ready",
      version: 7,
      loadError: null,
      refreshError: expect.stringMatching(/\w+ \w+/),
    });
  });

  it.each([
    { field: "loadError", data: undefined },
    { field: "refreshError", data: STATE },
  ])("says $field in the new language after a locale switch", async ({ field, data }) => {
    config.data = data;
    config.error = new Error("503");
    renderLayout();
    expect(read()).toMatchObject({ [field]: enUS.apiError.unknown });

    localeRuntime.i18n.addResourceBundle("fr-CA", "translation", frCA, true, true);
    await act(() => localeRuntime.i18n.changeLanguage("fr-CA"));

    expect(read()).toMatchObject({ [field]: frCA.apiError.unknown });
  });

  it("rolls the service date over once an overnight close passes while mounted", () => {
    // `useNow` ticks on an interval, so this one fakes the interval as well as the date.
    vi.useRealTimers();
    vi.useFakeTimers({ now: new Date("2026-10-29T08:00:00Z") });
    renderLayout();
    expect(read()).toMatchObject({ serviceDate: "2026-10-28" });

    // 09:01 UTC is 02:01 in Los Angeles, past the 28th's 02:00 close.
    act(() => void vi.advanceTimersByTime(61 * 60_000));

    expect(read()).toMatchObject({ serviceDate: "2026-10-29" });
  });

  it("observes the config afresh when another screen opens, so a stale one is refetched", async () => {
    const router = renderLayout();
    config.opened.mockClear();
    await act(() => router.navigate("/availability/hours"));
    expect(config.opened).toHaveBeenCalledTimes(1);
  });
});
