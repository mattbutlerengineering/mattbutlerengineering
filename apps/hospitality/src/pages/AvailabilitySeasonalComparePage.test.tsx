import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import type { AvailabilityConfig } from "@mbe/types";

vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));
const save = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useAvailability.js", () => ({
  useSaveAvailabilityConfig: () => ({ mutateAsync: save, isPending: false }),
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn() }),
  useAvailabilityConfig: () => ({ data: null, error: null }),
}));
vi.mock("../hooks/useAvailabilityPreview.js", () => ({
  useAvailabilityPreview: () => ({ result: null, isFetching: false, error: null, retry: () => {} }),
}));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

import type { AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { fixtureConfig } from "../components/availability/resolved-day-fixtures.js";
import { AvailabilitySeasonalComparePage } from "./AvailabilitySeasonalComparePage.js";

const TODAY = "2026-10-25";

/** The regular week (Fridays) plus Weeknight (Mon-Thu), which also runs Dinner. */
function twoSchedules(): AvailabilityConfig {
  const base = fixtureConfig();
  // Weeknight runs both services, as the e2e's does: the regular week's rows, copied.
  const copies = base.scheduleServices.map((s) => ({ ...s, id: `${s.id}-wk`, scheduleId: "wk" }));
  return {
    ...base,
    schedules: [
      ...base.schedules,
      { id: "wk", name: "Weeknight", kind: "alternate", isRegular: false },
    ],
    scheduleServices: [...base.scheduleServices, ...copies],
    assignments: [
      ...base.assignments,
      { id: "as-wk", scheduleId: "wk", weekdays: [1, 2, 3, 4], precedence: 1 },
    ],
  };
}

const refresh = vi.fn();
const offerUndo = vi.fn();

function scopeOf(rest: Partial<AvailabilityScope> = {}): AvailabilityScope {
  return {
    venueId: "venue-1",
    timezone: "America/Los_Angeles",
    today: TODAY,
    state: { config: twoSchedules(), version: 7, source: "rows" },
    load: "ready",
    loadError: null,
    isManager: true,
    rolePending: false,
    refresh,
    offerUndo,
    openClose: vi.fn(),
    openPause: vi.fn(),
    ...rest,
  };
}

function ScopeOutlet({ initial }: { readonly initial: AvailabilityScope }) {
  return <Outlet context={initial} />;
}

function renderPage(entry: string, scope: AvailabilityScope = scopeOf()) {
  const routes = [
    {
      path: "availability",
      element: <ScopeOutlet initial={scope} />,
      children: [
        { index: true, element: <div>Hub page</div> },
        { path: "seasonal", element: <div>Seasonal list</div> },
        { path: "seasonal/compare", element: <AvailabilitySeasonalComparePage /> },
        { path: "seasonal/:scheduleId", element: <div>Editor</div> },
      ],
    },
  ];
  const router = createMemoryRouter(routes, { initialEntries: [entry] });
  render(
    <ToastProvider>
      <main>
        <RouterProvider router={router} />
      </main>
    </ToastProvider>
  );
  return router;
}

describe("AvailabilitySeasonalComparePage", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("heads the page One service across all hours, takes focus, and links back to the list", () => {
    renderPage("/availability/seasonal/compare");
    expect(
      screen.getByRole("heading", { level: 1, name: "One service across all hours" })
    ).toHaveFocus();
    expect(screen.getByRole("link", { name: "Back to seasonal hours" })).toHaveAttribute(
      "href",
      "/availability/seasonal"
    );
    expect(
      screen.queryByText("Compare needs a service that two or more seasonal hours run.")
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);
  });

  it("keeps the heading outline in order once the draft's guest preview shows", async () => {
    renderPage("/availability/seasonal/compare");
    fireEvent.click(screen.getByRole("combobox", { name: "Weeknight · Booking" }));
    fireEvent.click(screen.getByRole("option", { name: "Phone only" }));
    const preview = await screen.findByRole("heading", { name: "Guest preview" });
    // Under the page's h1; it stays an h3 under the Schedules tab's "Compare services" h2.
    expect(preview.tagName).toBe("H2");
    const levels = screen.getAllByRole("heading").map((h) => Number(h.tagName.slice(1)));
    levels.forEach((level, i) => {
      if (i > 0) expect(level - levels[i - 1]!).toBeLessThanOrEqual(1);
    });
  });

  it("shows a loading status while the config loads", () => {
    renderPage("/availability/seasonal/compare", scopeOf({ state: null, load: "loading" }));
    expect(screen.getByRole("status", { name: "Loading seasonal hours" })).toBeInTheDocument();
  });
});
