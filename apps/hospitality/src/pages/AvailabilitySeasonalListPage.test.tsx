import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { addDays, applyChanges, resolveDay, validateConfig } from "@mbe/availability";
import type { AvailabilityConfig, AvailabilityConfigState } from "@mbe/types";

const save = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useAvailability.js", () => ({
  useSaveAvailabilityConfig: () => ({ mutateAsync: save, isPending: false }),
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

import type { AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import {
  testScope,
  type ScopeFields,
} from "../components/availability/availability-scope-test-helpers.js";
import { fixtureConfig } from "../components/availability/resolved-day-fixtures.js";
import { currentServiceDate } from "../utils/current-service-date.js";
import { AvailabilitySeasonalListPage } from "./AvailabilitySeasonalListPage.js";

const TODAY = "2026-10-25";

/** The regular week, Weeknight (Mon-Thu, in use) and Spare (used nowhere), all running every service. */
function threeSchedules(): AvailabilityConfig {
  const base = fixtureConfig();
  const rowsFor = (scheduleId: string) =>
    base.scheduleServices.map((s) => ({ ...s, id: `${s.id}-${scheduleId}`, scheduleId }));
  return {
    ...base,
    schedules: [
      ...base.schedules,
      { id: "wk", name: "Weeknight", kind: "alternate", isRegular: false },
      { id: "spare", name: "Spare", kind: "alternate", isRegular: false },
    ],
    scheduleServices: [...base.scheduleServices, ...rowsFor("wk"), ...rowsFor("spare")],
    assignments: [
      ...base.assignments,
      { id: "as-wk", scheduleId: "wk", weekdays: [1, 2, 3, 4], precedence: 1 },
    ],
  };
}

const stateOf = (config: AvailabilityConfig): AvailabilityConfigState => ({
  config,
  version: 7,
  source: "rows",
});

const offerUndo = vi.fn();
const refresh = vi.fn();

function scopeOf(rest: Partial<ScopeFields> = {}): AvailabilityScope {
  return testScope({
    venueId: "venue-1",
    timezone: "America/Los_Angeles",
    today: TODAY,
    state: stateOf(threeSchedules()),
    load: "ready",
    loadError: null,
    isManager: true,
    rolePending: false,
    refresh,
    offerUndo,
    openClose: vi.fn(),
    openPause: vi.fn(),
    ...rest,
  });
}

function renderPage(scope: AvailabilityScope, entry = "/availability/seasonal") {
  const routes = [
    {
      path: "availability",
      element: <Outlet context={scope} />,
      children: [
        { index: true, element: <div>Hub page</div> },
        { path: "seasonal", element: <AvailabilitySeasonalListPage /> },
      ],
    },
  ];
  const router = createMemoryRouter(routes, { initialEntries: [entry] });
  render(
    <main>
      <RouterProvider router={router} />
    </main>
  );
  return router;
}

const rowOf = (name: string) =>
  screen.getByRole("listitem", { name: (_, el) => el.textContent?.startsWith(name) ?? false });

describe("AvailabilitySeasonalListPage", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    // The page reads the service date from the clock: pin it to TODAY (noon in Los Angeles) so
    // the dated rules below stay ahead of it.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${TODAY}T19:00:00.000Z`));
    save.mockResolvedValue({ version: 8, changeId: "chg" });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("is headed Seasonal hours and takes focus there, with no Back link (the breadcrumb is the way back)", () => {
    renderPage(scopeOf());
    expect(screen.getByRole("heading", { level: 1, name: "Seasonal hours" })).toHaveFocus();
    expect(screen.queryByRole("link", { name: /Back to/ })).not.toBeInTheDocument();
  });

  it("shows each set of hours as a card headed by its name", () => {
    renderPage(scopeOf());
    expect(screen.getByRole("heading", { level: 3, name: "Weeknight" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Spare" })).toBeInTheDocument();
  });

  it("says where each set of hours is used, and lists no regular week", () => {
    renderPage(scopeOf());
    expect(within(rowOf("Weeknight")).getByText("Mon–Thu")).toBeInTheDocument();
    expect(within(rowOf("Spare")).getByText("Not used yet")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("points Edit and Duplicate at the address module, and Add at a new set", () => {
    renderPage(scopeOf());
    const weeknight = within(rowOf("Weeknight"));
    expect(weeknight.getByRole("link", { name: "Edit Weeknight" })).toHaveAttribute(
      "href",
      "/availability/seasonal/wk"
    );
    expect(weeknight.getByRole("link", { name: "Duplicate Weeknight" })).toHaveAttribute(
      "href",
      "/availability/seasonal/new?copy=wk"
    );
  });

  it("adds a set from the primary Button in the header, for a Manager only", () => {
    const router = renderPage(scopeOf());
    fireEvent.click(screen.getByRole("button", { name: "Add seasonal hours" }));
    expect(router.state.location.pathname).toBe("/availability/seasonal/new");
  });

  it("offers a Host no Add button", () => {
    renderPage(scopeOf({ isManager: false }));
    expect(screen.queryByRole("button", { name: "Add seasonal hours" })).not.toBeInTheDocument();
  });

  it("disables Delete for hours in use, with the reason as visible text tied to the button", () => {
    renderPage(scopeOf());
    const weeknight = within(rowOf("Weeknight"));
    const del = weeknight.getByRole("button", { name: "Delete Weeknight" });
    expect(del).toBeDisabled();
    const reason = weeknight.getByText(/Can’t delete.*Mon–Thu/);
    expect(reason).toBeVisible();
    expect(del).toHaveAccessibleDescription(reason.textContent ?? "");
    expect(within(rowOf("Spare")).getByRole("button", { name: "Delete Spare" })).toBeEnabled();
    expect(within(rowOf("Spare")).queryByText(/Can’t delete/)).not.toBeInTheDocument();
  });

  it("words the reason as its own sentence when only Use seasonal hours rules use the hours", () => {
    const config = threeSchedules();
    renderPage(
      scopeOf({
        state: stateOf({
          ...config,
          dateRules: [
            ...config.dateRules,
            {
              id: "r-use-spare",
              kind: "use_schedule",
              targetKind: "venue",
              startsOn: "2026-11-02",
              endsOn: "2026-11-02",
              useScheduleId: "spare",
            },
          ],
        }),
      })
    );
    expect(
      within(rowOf("Spare")).getByText(
        "Can’t delete. Used by 1 Use seasonal hours rule. Change those dates first."
      )
    ).toBeVisible();
  });

  it("deletes unused hours after a confirmation and offers Undo", async () => {
    renderPage(scopeOf());
    fireEvent.click(screen.getByRole("button", { name: "Delete Spare" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" })
    );
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0].body.changes).toEqual({
      upsert: {},
      remove: { schedules: ["spare"] },
    });
    await waitFor(() => expect(offerUndo).toHaveBeenCalledTimes(1));
  });

  it("shows the compare secondary Button when two sets of hours run one service", () => {
    const router = renderPage(scopeOf());
    fireEvent.click(screen.getByRole("button", { name: "Edit one service across all hours" }));
    expect(router.state.location.pathname).toBe("/availability/seasonal/compare");
  });

  it("shows the empty sentence and no compare link with regular hours only", () => {
    renderPage(scopeOf({ state: stateOf(fixtureConfig()) }));
    expect(
      screen.getByText("No seasonal hours. Add hours for a season or a period, such as summer.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /across all hours/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("shows a retry when the hours did not load", () => {
    renderPage(scopeOf({ state: null, load: "error", loadError: "Offline" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalled();
  });

  it("shows skeleton rows while loading", () => {
    renderPage(scopeOf({ state: null, load: "loading" }));
    expect(screen.getByRole("status", { name: "Loading seasonal hours" })).toBeInTheDocument();
  });
});

describe("AvailabilitySeasonalListPage: seasonal hours whose dates are over (#10369)", () => {
  // 10:00 PM on Sunday 2026-10-25 in Los Angeles; already 2026-10-26 in UTC, so a UTC date would
  // count a set ending "today" as over.
  const NOW = new Date("2026-10-26T05:00:00.000Z");
  const serviceDate = currentServiceDate(threeSchedules(), "America/Los_Angeles", NOW);
  const yesterday = addDays(serviceDate, -1);
  const FRIDAY = "2026-10-30";

  /** Summer: every day from June 1, ending on `endsOn`, winning over the regular week. */
  function withSummer(endsOn: string, startsOn = "2026-06-01"): AvailabilityConfig {
    const config = threeSchedules();
    return {
      ...config,
      schedules: [
        ...config.schedules,
        { id: "summer", name: "Summer", kind: "alternate", isRegular: false },
      ],
      scheduleServices: [
        ...config.scheduleServices,
        ...fixtureConfig().scheduleServices.map((s) => ({
          ...s,
          id: `${s.id}-summer`,
          scheduleId: "summer",
          closesAt: s.closesAt - 60,
          lastSeatingAt: s.lastSeatingAt - 60,
        })),
      ],
      assignments: [
        ...config.assignments,
        {
          id: "as-summer",
          scheduleId: "summer",
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          startsOn,
          endsOn,
          precedence: 2,
        },
      ],
    };
  }

  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    save.mockResolvedValue({ version: 8, changeId: "chg" });
  });
  afterEach(() => vi.useRealTimers());

  it("reads the service date in the venue's time zone, not UTC", () => {
    expect(serviceDate).toBe("2026-10-25");
    expect(NOW.toISOString().slice(0, 10)).toBe("2026-10-26");
  });

  it("lets a Manager delete a set whose last date was yesterday, with confirm and Undo", async () => {
    const config = withSummer(yesterday);
    renderPage(scopeOf({ state: stateOf(config) }));
    const summer = within(rowOf("Summer"));
    expect(summer.queryByText(/Can’t delete/)).not.toBeInTheDocument();
    fireEvent.click(summer.getByRole("button", { name: "Delete Summer" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" })
    );
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const changes = save.mock.calls[0]![0].body.changes;
    expect(changes).toEqual({
      upsert: {},
      remove: { schedules: ["summer"], assignments: ["as-summer"] },
    });
    await waitFor(() => expect(offerUndo).toHaveBeenCalledTimes(1));
    expect(offerUndo.mock.calls[0]![0]).toBe("Summer deleted");

    // Today and every later date resolve exactly as before: the set only described the past.
    const after = applyChanges(config, changes, NOW.toISOString());
    expect(validateConfig(after)).toEqual([]);
    const resolve = (c: AvailabilityConfig, date: string) => {
      const { explanation: _explanation, ...day } = resolveDay(
        { timezone: "America/Los_Angeles", config: c },
        date
      );
      return day;
    };
    for (const date of [serviceDate, FRIDAY]) {
      expect(resolve(after, date)).toEqual(resolve(config, date));
    }
    // Friday runs the regular week's hours, not Summer's shorter ones.
    expect(resolve(after, FRIDAY).scheduleId).toBe("regular");
  });

  it("keeps Delete off, with the reason as text, for a set whose last date is today", () => {
    renderPage(scopeOf({ state: stateOf(withSummer(serviceDate)) }));
    const summer = within(rowOf("Summer"));
    const del = summer.getByRole("button", { name: "Delete Summer" });
    expect(del).toBeDisabled();
    const reason = summer.getByText(/Can’t delete/);
    expect(reason).toBeVisible();
    expect(del).toHaveAccessibleDescription(reason.textContent ?? "");
  });

  it("keeps Delete off, with the reason as text, for a set that starts on a future date", () => {
    renderPage(scopeOf({ state: stateOf(withSummer("2027-08-31", "2027-06-01")) }));
    const summer = within(rowOf("Summer"));
    expect(summer.getByRole("button", { name: "Delete Summer" })).toBeDisabled();
    expect(summer.getByText(/Can’t delete/)).toBeVisible();
  });

  /** `config` plus a "Use seasonal hours" rule putting Summer on next Friday. */
  function withFridayRule(config: AvailabilityConfig): AvailabilityConfig {
    return {
      ...config,
      dateRules: [
        ...config.dateRules,
        {
          id: "r-use-summer",
          kind: "use_schedule",
          targetKind: "venue",
          startsOn: FRIDAY,
          endsOn: FRIDAY,
          useScheduleId: "summer",
        },
      ],
    };
  }

  it("blames the future rule, not past dates, when the set's assignment ended yesterday (#10377)", () => {
    renderPage(scopeOf({ state: stateOf(withFridayRule(withSummer(yesterday))) }));
    const summer = within(rowOf("Summer"));
    const del = summer.getByRole("button", { name: "Delete Summer" });
    expect(del).toBeDisabled();
    const reason = summer.getByText(
      "Can’t delete. Used by 1 Use seasonal hours rule. Change those dates first."
    );
    expect(reason).toBeVisible();
    expect(del).toHaveAccessibleDescription(reason.textContent ?? "");
    expect(summer.queryByText(/Can’t delete: used/)).not.toBeInTheDocument();
  });

  it("still names the dates when the set's assignment reaches today, rule or not", () => {
    renderPage(scopeOf({ state: stateOf(withFridayRule(withSummer(serviceDate))) }));
    const summer = within(rowOf("Summer"));
    const del = summer.getByRole("button", { name: "Delete Summer" });
    expect(del).toBeDisabled();
    const reason = summer.getByText(/Can’t delete: used .+\. Change those days first\./);
    expect(reason).toBeVisible();
    expect(del).toHaveAccessibleDescription(reason.textContent ?? "");
  });

  it("shows a Host no Delete, even for a set that is over", () => {
    renderPage(scopeOf({ isManager: false, state: stateOf(withSummer(yesterday)) }));
    expect(within(rowOf("Summer")).queryByRole("button", { name: /Delete/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
  });
});
