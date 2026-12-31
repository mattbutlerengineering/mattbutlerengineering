import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityChangeEntry, AvailabilityConfigState } from "@mbe/types";
import { AvailabilityHistoryRoute } from "../components/availability/AvailabilityHistoryRoute.js";
import { TODAY, venue } from "../components/availability/hub/hub-rows-test-helpers.js";
import type { AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { testScope } from "../components/availability/availability-scope-test-helpers.js";
import { AvailabilityHubPage } from "./AvailabilityHubPage.js";

/**
 * History at its own address (availability-hub C2.6): a page of its own, with the hub and the
 * History route mounted as `main.tsx` mounts them. Back leaves it; View day lands on the calendar
 * with the date in the address.
 */

const mutateAsync = vi.hoisted(() => vi.fn());
const role = vi.hoisted(() => ({ isManager: true, pending: false }));

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "venue-1", selectedVenue: { id: "venue-1", settings: {} } }),
}));
vi.mock("../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: () => ({ data: { version: 7 } }),
}));
vi.mock("../hooks/useAvailability.js", () => ({
  useAvailabilityChanges: () => ({
    items: [ENTRY],
    isLoading: false,
    error: null,
    hasMore: false,
    isLoadingMore: false,
    showMore: vi.fn(),
    retry: vi.fn(),
  }),
  useAvailabilityConfig: () => ({ data: { version: 7 } }),
  useRevertAvailabilityChange: () => ({ mutateAsync, isPending: false }),
}));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));
vi.mock("../hooks/useNow.js", () => ({ useNow: () => new Date("2026-11-12T18:00:00Z") }));
vi.mock("../hooks/useFloorPlans.js", () => ({
  useVenueFloorPlanSections: () => ({ data: [] }),
}));
vi.mock("../hooks/useHolidayDecisions.js", () => ({
  useHolidayDecisions: () => ({ data: [] }),
}));
vi.mock("../components/availability/use-holidays.js", () => ({
  useHolidayCountry: () => null,
}));
vi.mock("../components/availability/TodayLine.js", () => ({ TodayLine: () => null }));
vi.mock("../hooks/useVenueReadiness.js", () => ({
  useVenueReadiness: () => ({ status: "operational", completedSteps: [], nextStep: null }),
}));

const ENTRY: AvailabilityChangeEntry = {
  id: "chg-1",
  actorId: "auth0|me",
  at: "2026-11-10T18:00:00.000Z",
  kind: "config",
  summary: "Availability updated: 1 added, 0 changed, 0 removed",
  affectedFrom: "2026-11-20",
  affectedTo: "2026-11-20",
  notifiedGuests: false,
  revertedById: null,
  revertible: true,
};

const scope = (): AvailabilityScope =>
  testScope({
    venueId: "venue-1",
    timezone: "America/Los_Angeles",
    today: TODAY,
    state: { config: venue(), version: 7, source: "rows" } as AvailabilityConfigState,
    load: "ready",
    loadError: null,
    // While the role is read the scope says `isManager: false` too (useAvailabilityScope).
    isManager: role.isManager && !role.pending,
    rolePending: role.pending,
    refresh: vi.fn(),
    offerUndo: vi.fn(),
    openClose: vi.fn(),
    openPause: vi.fn(),
  });

/** `/setup`, then `url`: the hub, the History route and the calendar as siblings, as in `main.tsx`. */
function renderAt(url: string) {
  const router = createMemoryRouter(
    [
      { path: "setup", element: <div>Setup Hub</div> },
      { path: "activity", element: <div data-testid="activity-page">Activity page</div> },
      {
        path: "availability",
        element: <Outlet context={scope()} />,
        children: [
          { index: true, element: <AvailabilityHubPage /> },
          { path: "history", element: <AvailabilityHistoryRoute /> },
          { path: "calendar", element: <div>Calendar page</div> },
        ],
      },
    ],
    { initialEntries: ["/setup", url], initialIndex: 1 }
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <main>
          <RouterProvider router={router} />
        </main>
      </ToastProvider>
    </QueryClientProvider>
  );
  return router;
}

const address = (router: ReturnType<typeof renderAt>) =>
  `${router.state.location.pathname}${router.state.location.search}`;
const historyLink = () => screen.getByRole("link", { name: "History" });
const page = () => screen.getByTestId("history-page");
const back = async (router: ReturnType<typeof renderAt>) => {
  await act(() => router.navigate(-1));
};

describe("History at /availability/history", () => {
  beforeEach(() => {
    mutateAsync.mockReset();
    mutateAsync.mockResolvedValue({ version: 8 });
    role.isManager = true;
    role.pending = false;
  });

  it("loaded by its address, renders History as a page with no hub or dialog around it", () => {
    renderAt("/availability/history");
    expect(page()).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "History" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "History" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 1, name: "Availability" })
    ).not.toBeInTheDocument();
  });

  it("opened from the hub's History link, Back returns to the hub", async () => {
    const router = renderAt("/availability");
    await userEvent.setup().click(historyLink());
    await waitFor(() => expect(address(router)).toBe("/activity?category=availability&preset=all"));
    expect(screen.getByTestId("activity-page")).toBeInTheDocument();
    await back(router);
    expect(address(router)).toBe("/availability");
  });

  it("Back from History puts focus on the hub's heading, as from every other hub page", async () => {
    const router = renderAt("/availability");
    await userEvent.setup().click(historyLink());
    await waitFor(() => expect(screen.getByTestId("activity-page")).toBeInTheDocument());
    await back(router);
    // The hub mounts afresh, so it takes focus as on any arrival (#10292).
    const heading = screen.getByRole("heading", { level: 1, name: "Availability" });
    await waitFor(() => expect(heading).toHaveFocus());
    // And it stays there once the frames after it have run: nothing moves it to the History link.
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await act(async () => {
      await frame();
      await frame();
      await frame();
    });
    expect(heading).toHaveFocus();
  });

  it("View day lands on the calendar with that date in the address", async () => {
    const router = renderAt("/availability/history");
    fireEvent.click(within(page()).getByRole("button", { name: "View day" }));
    await waitFor(() => expect(address(router)).toBe("/availability/calendar?date=2026-11-20"));
    expect(screen.getByText("Calendar page")).toBeInTheDocument();
    // A step forward: Back returns to History.
    await back(router);
    expect(address(router)).toBe("/availability/history");
  });

  it("offers a Manager Undo, which sends the same revert call", async () => {
    renderAt("/availability/history");
    fireEvent.click(within(page()).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        changeId: "chg-1",
        expectedVersion: 7,
      })
    );
  });

  it("offers no Undo while the role is still being read", () => {
    role.pending = true;
    renderAt("/availability/history");
    expect(within(page()).getByRole("button", { name: "View day" })).toBeInTheDocument();
    expect(within(page()).queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("shows a Host the list with View day and no Undo", () => {
    role.isManager = false;
    renderAt("/availability/history");
    expect(within(page()).getByRole("button", { name: "View day" })).toBeInTheDocument();
    expect(within(page()).queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });
});
