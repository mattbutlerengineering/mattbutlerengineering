import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  AvailabilityConfigV2State,
} from "@mbe/types";
import {
  TODAY,
  block,
  seasonal,
  specialHours,
  venue,
} from "../components/availability/hub/hub-rows-test-helpers.js";
import { focusHubRowOnReturn } from "../components/availability/hub-return-focus.js";
import type { AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import {
  testScope,
  type ScopeFields,
} from "../components/availability/availability-scope-test-helpers.js";
import type { VenueReadiness } from "../hooks/useVenueReadiness.js";
import { AvailabilityHubPage } from "./AvailabilityHubPage.js";
import {
  apiWrapper,
  fakeApi,
  resetFakeApi,
} from "../components/availability/closure-api-test-helpers.js";

const selected = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
// 10:00 AM in Los Angeles on the fixtures' today.
const NOW = vi.hoisted(() => new Date("2026-11-12T18:00:00Z"));
const OPERATIONAL: VenueReadiness = {
  status: "operational",
  completedSteps: ["onboarding", "operating-hours", "floor-plan"],
  nextStep: null,
  progress: 100,
};
const readiness = vi.hoisted(() => ({ current: null as unknown as VenueReadiness }));

vi.mock("../hooks/useIsManager.js", () => ({ useIsManager: () => true }));
vi.mock("../hooks/useSectionNames.js", () => ({ useSectionNames: () => new Map() }));
vi.mock("../hooks/useVenueReadiness.js", () => ({ useVenueReadiness: () => readiness.current }));

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "venue-1", selectedVenue: selected }),
}));
vi.mock("../hooks/useNow.js", () => ({ useNow: () => NOW }));
vi.mock("../hooks/useFloorPlans.js", () => ({
  useVenueFloorPlanSections: () => ({ data: [{ id: "sec-patio", name: "Patio" }] }),
}));
// Resume asks once in the Reopen dialog, which reads the outcome counts and reopens.
vi.mock("../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("../components/availability/closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("../hooks/useHolidayDecisions.js", () => ({
  useHolidayDecisions: () => ({ data: [] }),
}));
vi.mock("../components/availability/use-holidays.js", () => ({
  useHolidayCountry: () => null,
}));
// The Today line has its own tests and its own reads; the hub only places it.
vi.mock("../components/availability/TodayLine.js", () => ({
  TodayLine: ({ bannerShowsOnline }: { bannerShowsOnline: boolean }) => (
    <p data-testid="today-line" data-banner={String(bannerShowsOnline)} />
  ),
}));

const refresh = vi.fn();

const stateOf = (
  config: AvailabilityConfigV2,
  source: AvailabilityConfigV2State["source"] = "rows"
): AvailabilityConfigV2State => ({ config, version: 1, source });

function scopeOf(rest: Partial<ScopeFields> = {}): AvailabilityScope {
  return testScope({
    venueId: "venue-1",
    timezone: "America/Los_Angeles",
    today: TODAY,
    state: stateOf(venue()),
    load: "ready",
    loadError: null,
    isManager: true,
    rolePending: false,
    refresh,
    offerUndo: vi.fn(),
    openClose,
    openPause,
    ...rest,
  });
}

const openClose = vi.fn();
const openPause = vi.fn();

function renderHub(scope: AvailabilityScope, url = "/availability") {
  const router = createMemoryRouter(
    [
      { path: "setup", element: <div>Setup Hub</div> },
      {
        path: "availability",
        element: <Outlet context={scope} />,
        children: [
          { index: true, element: <AvailabilityHubPage /> },
          { path: "calendar", element: <div>Today&apos;s page</div> },
          { path: "special-dates", element: <div>Date exceptions page</div> },
          { path: "hours", element: <div>Regular hours page</div> },
          { path: "seasonal/new", element: <div>New seasonal hours page</div> },
        ],
      },
    ],
    { initialEntries: ["/setup", url], initialIndex: 1 }
  );
  render(
    <ToastProvider>
      <main>
        <RouterProvider router={router} />
      </main>
    </ToastProvider>,
    { wrapper: apiWrapper() }
  );
  return router;
}

const address = (router: ReturnType<typeof renderHub>) =>
  `${router.state.location.pathname}${router.state.location.search}`;
const row = (n: number) => screen.getByTestId(`hub-row-${n}`);
const hrefOf = (link: HTMLElement) => link.getAttribute("href");

describe("AvailabilityHubPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFakeApi();
    selected.settings = {};
    readiness.current = OPERATIONAL;
  });

  it("has one page heading, takes focus on it, and places the Today line without a banner", () => {
    renderHub(scopeOf());
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("Availability");
    expect(headings[0]).toHaveFocus();
    // No pause banner on the hub, so the line itself says when online booking is paused.
    expect(screen.getByTestId("today-line")).toHaveAttribute("data-banner", "false");
  });

  it("puts focus on a row an editor saved from, in place of the heading", () => {
    focusHubRowOnReturn("hub-row-1");
    renderHub(scopeOf());
    expect(within(row(1)).getByRole("link", { name: "Edit Regular hours" })).toHaveFocus();
  });

  it("shows date exceptions as Date and What happens rows", () => {
    const config = venue([], [specialHours("r-special", "2026-12-24")]);
    renderHub(scopeOf({ state: stateOf(config) }));
    const table = within(row(3)).getByRole("table", { name: "Upcoming date exceptions" });
    expect(within(table).getByRole("columnheader", { name: "Date" })).toBeVisible();
    expect(within(table).getByRole("columnheader", { name: "What happens" })).toBeVisible();
    expect(within(table).getByText("Dec 24")).toBeVisible();
    expect(within(table).getByText("Special hours")).toBeVisible();
  });

  it("lists the five rows in the order they win, under the line that says so", () => {
    renderHub(scopeOf());
    expect(screen.getByRole("heading", { level: 2, name: "Your rules" })).toBeInTheDocument();
    expect(screen.getByText("Later rules win on the dates they cover.")).toBeInTheDocument();
    const rows = within(screen.getByRole("list", { name: "Your rules" })).queryAllByRole(
      "heading",
      {
        level: 3,
      }
    );
    expect(rows.map((h) => h.textContent)).toEqual([
      "Regular hours",
      "Seasonal hours",
      "Date exceptions and holidays",
      "Blocks",
      "Booking rules",
    ]);
  });

  it("gives a Manager one action per row, each named for its row, and a link per service", () => {
    renderHub(scopeOf());
    expect(hrefOf(within(row(1)).getByRole("link", { name: "Edit Regular hours" }))).toBe(
      "/availability/hours"
    );
    expect(hrefOf(within(row(1)).getByRole("link", { name: /^Dinner 5:00p–10:00p/ }))).toMatch(
      /^\/availability\/hours\?service=./
    );
    expect(hrefOf(within(row(2)).getByRole("link", { name: "Add Seasonal hours" }))).toBe(
      "/availability/seasonal/new"
    );
    expect(
      hrefOf(within(row(3)).getByRole("link", { name: "Edit Date exceptions and holidays" }))
    ).toBe("/availability/special-dates");
    expect(hrefOf(within(row(4)).getByRole("link", { name: "View Blocks" }))).toBe(
      "/availability/closures"
    );
    expect(hrefOf(within(row(5)).getByRole("link", { name: "Edit Booking rules" }))).toBe(
      "/availability/booking-rules"
    );
    expect(within(row(1)).getByRole("link", { name: /^Dinner 5:00p–10:00p/ })).toBeVisible();
    expect(within(row(1)).getByRole("table", { name: "Regular hours by day" })).toBeVisible();
    expect(within(row(1)).getByRole("columnheader", { name: "Day" })).toBeVisible();
    expect(within(row(1)).getByRole("columnheader", { name: "Hours" })).toBeVisible();
    expect(within(row(1)).getByText("last seating 9:00p")).toBeVisible();
    for (const n of [1, 2, 3, 4, 5])
      expect(within(row(n)).getAllByRole("link").length).toBe(n === 1 ? 2 : 1);
    expect(hrefOf(screen.getByRole("link", { name: "Open calendar" }))).toBe(
      "/availability/calendar?tab=calendar"
    );
    expect(hrefOf(screen.getByRole("link", { name: "History" }))).toBe(
      "/activity?category=availability&preset=all&venue=venue-1"
    );
  });

  describe("Close or pause (C2.4)", () => {
    const menuButton = () => screen.getByRole("button", { name: "Close or pause" });

    it("is a menu of two, after the Today line and before the date check", async () => {
      const user = userEvent.setup();
      renderHub(scopeOf());
      const dateField = screen.getByRole("combobox", { name: "Check a date" });
      expect(
        menuButton().compareDocumentPosition(dateField) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      await user.click(menuButton());
      expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
        "Close the venue or part of it",
        "Pause online booking",
      ]);
    });

    it("opens Close on the whole venue, the date still to ask", async () => {
      const user = userEvent.setup();
      renderHub(scopeOf());
      await user.click(menuButton());
      await user.click(screen.getByRole("menuitem", { name: "Close the venue or part of it" }));
      await waitFor(() => expect(openClose).toHaveBeenCalledWith({ kind: "venue" }));
      expect(openPause).not.toHaveBeenCalled();
    });

    it("opens Pause: the second of pause tonight's three steps", async () => {
      const user = userEvent.setup();
      renderHub(scopeOf());
      await user.click(menuButton());
      await user.click(screen.getByRole("menuitem", { name: "Pause online booking" }));
      await waitFor(() => expect(openPause).toHaveBeenCalledTimes(1));
    });

    it("does not offer a second pause while one is in force (#8687)", async () => {
      const user = userEvent.setup();
      const paused = venue([
        {
          id: "pause-1",
          targetKind: "channel",
          channels: ["online"],
          startsOn: TODAY,
          endsOn: TODAY,
          repeatWeekdays: [],
          excludedDates: [],
          source: "pause",
        },
      ]);
      renderHub(scopeOf({ state: stateOf(paused) }));
      await user.click(menuButton());
      expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
        "Close the venue or part of it",
      ]);
    });

    it("is not offered to a Host, nor while the role is read", () => {
      renderHub(scopeOf({ isManager: false }));
      expect(screen.queryByRole("button", { name: "Close or pause" })).not.toBeInTheDocument();
    });
  });

  describe("Resume (L3.2)", () => {
    const PAUSE: AvailabilityBlock = {
      id: "r-pause",
      targetKind: "channel",
      channels: ["online"],
      startsOn: TODAY,
      endsOn: TODAY,
      repeatWeekdays: [],
      excludedDates: [],
      source: "pause",
    };
    const paused = () => scopeOf({ state: stateOf(venue([PAUSE])) });

    beforeAll(async () => {
      await import("../components/availability/hub/ResumePauseDialog.js");
    });

    it("puts Resume on row 4 while online booking is paused, and asks once before it resumes", async () => {
      renderHub(paused());
      const resume = within(row(4)).getByRole("button", { name: "Resume online booking" });
      expect(within(row(4)).getByRole("link", { name: "View Blocks" })).toBeVisible();
      fireEvent.click(resume);
      const dialog = await screen.findByRole("dialog");
      const confirm = within(dialog).getByRole("button", { name: /^Resume/ });
      await waitFor(() => expect(confirm).toBeEnabled());
      fireEvent.click(confirm);
      await waitFor(() => expect(fakeApi.availability.reopenClosureV2).toHaveBeenCalledTimes(1));
      expect(fakeApi.availability.reopenClosureV2.mock.calls[0]!.slice(0, 2)).toEqual([
        "venue-1",
        "r-pause",
      ]);
    });

    it("offers no Resume when nothing is paused", () => {
      renderHub(scopeOf());
      expect(screen.queryByRole("button", { name: "Resume online booking" })).toBeNull();
    });

    it("offers a Host no Resume", () => {
      renderHub({ ...paused(), isManager: false });
      expect(screen.queryByRole("button", { name: "Resume online booking" })).toBeNull();
    });
  });

  it("reads Edit on seasonal hours once a set exists", () => {
    const config = venue([], [], seasonal("summer", "Summer hours", "2027-06-01"));
    renderHub(scopeOf({ state: stateOf(config) }));
    expect(within(row(2)).getByRole("link", { name: "Edit Seasonal hours" })).toBeVisible();
    expect(within(row(2)).getByRole("table", { name: "Seasonal hours by date" })).toBeVisible();
    expect(within(row(2)).getByRole("columnheader", { name: "Dates" })).toBeVisible();
    expect(within(row(2)).getByRole("columnheader", { name: "Seasonal hours" })).toBeVisible();
    expect(within(row(2)).getByText("from Jun 1")).toBeVisible();
    expect(within(row(2)).getByText("Summer hours")).toBeVisible();
  });

  it("lists two lines that read the same, without a duplicate key", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const config = { ...venue(), availabilityBlocks: [block("r-first"), block("r-second")] };
    renderHub(scopeOf({ state: stateOf(config) }));
    expect(within(row(4)).getAllByText("Closed today")).toHaveLength(2);
    expect(errors.mock.calls.filter((call) => /same key/.test(String(call[0])))).toEqual([]);
    errors.mockRestore();
  });

  it("shows a Host no edit control: View on rows 3 and 4, and services as plain text", () => {
    renderHub(scopeOf({ isManager: false }));
    expect(screen.queryByRole("link", { name: /^(Edit|Add)/ })).not.toBeInTheDocument();
    expect(
      within(row(3)).getByRole("link", { name: "View Date exceptions and holidays" })
    ).toBeVisible();
    expect(within(row(4)).getByRole("link", { name: "View Blocks" })).toBeVisible();
    for (const n of [1, 2, 5]) expect(within(row(n)).queryByRole("link")).not.toBeInTheDocument();
    expect(within(row(1)).getByText("Dinner")).toBeVisible();
    expect(within(row(1)).getByText("5:00p–10:00p")).toBeVisible();
    // Reading is not editing: a Host still checks a date and opens the calendar and the history.
    expect(screen.getByRole("combobox", { name: "Check a date" })).toBeVisible();
    expect(screen.getByRole("link", { name: "History" })).toBeVisible();
  });

  describe("the date check", () => {
    const type = async (text: string) => {
      const user = userEvent.setup();
      await user.type(screen.getByRole("combobox", { name: "Check a date" }), `${text}{Enter}`);
    };

    it("answers a typed date in one sentence and marks the row that decided it", async () => {
      const config = venue([], [specialHours("r-special", "2026-12-24")]);
      renderHub(scopeOf({ state: stateOf(config) }));
      expect(screen.queryByText(/^decides/)).not.toBeInTheDocument();
      await type("12/24/2026");
      expect(screen.getByTestId("hub-date-answer")).toHaveTextContent(
        "Thu, Dec 24: Dinner 4:00 PM–8:00 PM. Decided by your date exception, which wins over your regular hours."
      );
      expect(within(row(3)).getByText("decides Dec 24")).toBeVisible();
      expect(screen.getAllByText(/^decides/)).toHaveLength(1);
      // The calendar cannot open on a date yet (D5.3), so no link promises it will.
      expect(screen.queryByRole("link", { name: /Open this date/ })).not.toBeInTheDocument();
    });

    it("marks regular hours when nothing else covers the date", async () => {
      renderHub(scopeOf());
      await type("12/25/2026");
      expect(within(row(1)).getByText("decides Dec 25")).toBeVisible();
    });

    it("marks no row for a date no rule covers", async () => {
      renderHub(
        scopeOf({ state: stateOf({ ...venue(), weeklySchedules: [], weeklyScheduleServices: [] }) })
      );
      await type("12/24/2025");
      expect(screen.getByTestId("hub-date-answer")).toHaveTextContent(
        "Wed, Dec 24: closed. No hours cover this date."
      );
      expect(screen.queryByText(/^decides/)).not.toBeInTheDocument();
    });

    it("answers nothing for text that is no date, and leaves the problem to the field", async () => {
      renderHub(scopeOf());
      await type("12/24/2026");
      await userEvent.clear(screen.getByRole("combobox", { name: "Check a date" }));
      await type("next blue moon");
      expect(screen.getByTestId("hub-date-answer")).toBeEmptyDOMElement();
      expect(screen.queryByText(/^decides/)).not.toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Check a date" })).toBeInvalid();
    });
  });

  describe("a venue with no hours", () => {
    const empty = () => stateOf(venue(), "empty");

    it("sends a Manager to regular hours with a replace", async () => {
      const router = renderHub(scopeOf({ state: empty() }));
      await waitFor(() => expect(address(router)).toBe("/availability/hours"));
      expect(router.state.historyAction).toBe("REPLACE");
    });

    it("tells a Host who sets the hours, and offers nothing to press", () => {
      const router = renderHub(scopeOf({ state: empty(), isManager: false }));
      expect(
        screen.getByText("No hours are set yet. A manager sets regular hours here.")
      ).toBeVisible();
      expect(address(router)).toBe("/availability");
      expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    });

    it("waits for the role: no redirect and no Host sentence while it is pending", () => {
      const router = renderHub(scopeOf({ state: empty(), isManager: false, rolePending: true }));
      expect(address(router)).toBe("/availability");
      expect(screen.queryByText(/No hours are set yet/)).not.toBeInTheDocument();
      expect(screen.getByRole("status", { name: "Loading your rules" })).toBeInTheDocument();
    });
  });

  it("shows a loading state while the config loads, with no rows", () => {
    renderHub(scopeOf({ state: null, load: "loading" }));
    expect(screen.getByRole("status", { name: "Loading your rules" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
    expect(screen.getByTestId("today-line")).toBeInTheDocument();
  });

  it("says when the config failed to load, with the reason and a retry, in place of the rows", async () => {
    renderHub(scopeOf({ state: null, load: "error", loadError: "The server did not answer." }));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load availability");
    expect(alert).toHaveTextContent("The server did not answer.");
    expect(screen.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
    await userEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("renders no rows for hours nobody can read", () => {
    renderHub(scopeOf({ state: stateOf(venue(), "unreadable"), load: "error" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Your rules didn't load. Try again.");
    expect(screen.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
  });

  it("asks for a venue when none is selected", () => {
    renderHub(scopeOf({ venueId: null, state: null, load: "loading" }));
    expect(screen.getByText("Select a venue to see its availability.")).toBeVisible();
    expect(screen.queryByTestId("today-line")).not.toBeInTheDocument();
  });

  describe("the index's addresses", () => {
    it.each([
      ["/availability?tab=special", "/availability/special-dates", "Date exceptions page"],
      ["/availability?action=addSchedule", "/availability/seasonal/new", "New seasonal hours page"],
    ])("sends the old address %s to %s with a replace", async (old, next, page) => {
      const router = renderHub(scopeOf(), old);
      await waitFor(() => expect(address(router)).toBe(next));
      expect(router.state.historyAction).toBe("REPLACE");
      expect(screen.getByText(page)).toBeInTheDocument();
    });

    it("sends the old Schedules address to regular hours, with a replace", async () => {
      const router = renderHub(scopeOf(), "/availability?tab=schedules");
      await waitFor(() => expect(address(router)).toBe("/availability/hours"));
      expect(router.state.historyAction).toBe("REPLACE");
      expect(screen.getByText("Regular hours page")).toBeInTheDocument();
    });

    it("sends ?closeSection= to the hub's own Close of that section, once", async () => {
      const router = renderHub(scopeOf(), "/availability?closeSection=sec-bar");
      await waitFor(() => expect(address(router)).toBe("/availability?close=section:sec-bar"));
      expect(router.state.historyAction).toBe("REPLACE");
      expect(screen.getByRole("heading", { level: 1, name: "Availability" })).toBeVisible();
    });

    it.each(["/availability", "/availability?tab=nope&x=1", "/availability?close=tonight"])(
      "stays on the hub at %s",
      (url) => {
        const router = renderHub(scopeOf(), url);
        expect(address(router)).toBe(url);
        expect(screen.getByRole("heading", { level: 1, name: "Availability" })).toBeVisible();
      }
    );

    it("no longer links to the retired Availability map (#10032)", () => {
      renderHub(scopeOf());
      expect(screen.queryByRole("link", { name: "Availability map" })).toBeNull();
    });
  });

  describe("launch progress before launch (#10032)", () => {
    it("shows a Manager the launch progress strip while the venue is in setup", () => {
      readiness.current = {
        status: "setup",
        completedSteps: ["onboarding"],
        nextStep: "operating-hours",
        progress: 33,
      };
      renderHub(scopeOf());
      const strip = screen.getByRole("region", { name: "Launch progress" });
      expect(strip).toHaveTextContent("1 of 3");
      const steps = within(strip).getAllByRole("listitem");
      expect(steps.map((step) => step.textContent)).toEqual([
        "Venue basicsDone",
        "Regular hoursNext",
        "Floor planNot yet",
      ]);
    });

    it("shows a Host no strip before launch", () => {
      readiness.current = { ...readiness.current, status: "setup" };
      renderHub(scopeOf({ isManager: false }));
      expect(screen.queryByRole("region", { name: "Launch progress" })).toBeNull();
    });

    it("shows no strip once the venue is operational", () => {
      renderHub(scopeOf());
      expect(screen.queryByRole("region", { name: "Launch progress" })).toBeNull();
    });
  });
});
