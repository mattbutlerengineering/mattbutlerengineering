import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from "react-router";
import { axe } from "vitest-axe";
import type { DayTraceResult } from "@mbe/types";
import { venue } from "../components/availability/hub/hub-rows-test-helpers.js";
import { resolveDayV2 } from "@mbe/availability";
import { fixtureConfigV2, TEST_TZ } from "../components/availability/test-fixture-v2.js";

const trace = vi.hoisted(() => ({
  value: {
    data: undefined as unknown,
    isLoading: false,
    error: null as Error | null,
    refetch: vi.fn(),
  },
  params: vi.fn(),
}));

vi.mock("../hooks/useDayTrace.js", () => ({
  useDayTrace: (params: unknown) => {
    trace.params(params);
    return trace.value;
  },
}));
const walk = vi.hoisted(() => ({ params: vi.fn() }));
vi.mock("../hooks/useWalkRequest.js", () => ({
  useWalkRequest: (params: unknown) => {
    walk.params(params);
    return { data: BLOCKED_WALK, isLoading: false, error: null, refetch: vi.fn() };
  },
}));
vi.mock("../hooks/useFloorPlans.js", () => ({
  useVenueFloorPlanSections: () => ({ data: [], isLoading: false, error: null }),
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
import { BLOCKED_WALK } from "../components/availability/walk-test-fixtures.js";
import { WalkRedirect } from "../components/availability/WalkRedirect.js";
import { AvailabilityExplainPage } from "./AvailabilityExplainPage.js";

const day = resolveDayV2(
  { timezone: TEST_TZ, config: fixtureConfigV2({ weekdays: [5] }) },
  "2026-12-04"
);

const time = (minute: number, rest: Record<string, unknown> = {}) => ({
  serviceId: "svc-dinner",
  serviceName: "Dinner",
  minute,
  time: `${Math.floor(minute / 60)}:00`,
  startsAt: null,
  outcome: "bookable" as const,
  ...rest,
});

const RESULT: DayTraceResult = {
  serviceDate: "2026-12-04",
  partySize: 2,
  channel: "online",
  day: { ...day, explanation: day.explanation } as unknown as DayTraceResult["day"],
  basis: "current_rules",
  times: [
    time(1020),
    time(1140, {
      outcome: "removed",
      reason: {
        code: "pacing",
        scope: "venue",
        limit: 3,
        windowMinutes: 15,
        covers: 3,
        partySize: 2,
      },
    }),
    time(1200, {
      outcome: "removed",
      reason: { code: "no_free_table", suitableTables: 4 },
    }),
  ],
} as DayTraceResult;

function scopeOf(rest: Partial<ScopeFields> = {}): AvailabilityScope {
  return testScope({
    venueId: "venue-1",
    timezone: "America/Los_Angeles",
    today: "2026-11-27",
    state: { config: venue(), version: 1, source: "rows" as const },
    load: "ready",
    loadError: null,
    isManager: true,
    rolePending: false,
    refresh: vi.fn(),
    offerUndo: vi.fn(),
    openClose: vi.fn(),
    openPause: vi.fn(),
    ...rest,
  });
}

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{`${pathname}${search}`}</output>;
}

function renderPage(
  entry = "/availability/explain?date=2026-12-04&partySize=2",
  scope = scopeOf()
) {
  const router = createMemoryRouter(
    [
      {
        path: "availability",
        element: (
          <>
            <Outlet context={scope} />
            <Where />
          </>
        ),
        children: [
          { index: true, element: <div>Hub</div> },
          { path: "explain", element: <AvailabilityExplainPage /> },
          { path: "explain/walk", element: <WalkRedirect /> },
        ],
      },
    ],
    { initialEntries: [entry] }
  );
  return render(
    <main>
      <RouterProvider router={router} />
    </main>
  );
}

describe("AvailabilityExplainPage", () => {
  beforeEach(() => {
    trace.params.mockClear();
    trace.value = { data: RESULT, isLoading: false, error: null, refetch: vi.fn() };
  });

  it("reads the date and party size from the address, with one h1", () => {
    renderPage("/availability/explain?date=2026-12-04&partySize=6");
    expect(trace.params).toHaveBeenCalledWith({
      venueId: "venue-1",
      date: "2026-12-04",
      partySize: 6,
    });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("defaults to today and a party of 2", () => {
    renderPage("/availability/explain");
    expect(trace.params).toHaveBeenCalledWith({
      venueId: "venue-1",
      date: "2026-11-27",
      partySize: 2,
    });
  });

  it("answers in one line, then shows every time with its outcome and reason", () => {
    renderPage();
    expect(
      screen.getByText(
        "1 time bookable for a party of 2. The most common reason times are missing is pacing."
      )
    ).toBeInTheDocument();
    const rows = screen.getAllByTestId("explain-time");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("Bookable")).toBeInTheDocument();
    expect(
      within(rows[1]!).getByText(/Pacing: 3 of 3 covers already booked at 7:00 PM/)
    ).toBeInTheDocument();
    expect(within(rows[2]!).getByText(/Every suitable table is booked/)).toBeInTheDocument();
  });

  it("shows the rules that set the hours, from the same layer stack as the day drawer", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { level: 2, name: "Rules that set the hours" })
    ).toBeVisible();
    expect(screen.getByRole("heading", { level: 3, name: "Why this day" })).toBeVisible();
  });

  it("links each removed time to the screen that edits its rule", () => {
    renderPage();
    expect(screen.getByRole("link", { name: "Edit booking rules, for 7:00 PM" })).toHaveAttribute(
      "href",
      "/availability/booking-rules"
    );
    expect(screen.getByRole("link", { name: "Edit the floor plan, for 8:00 PM" })).toHaveAttribute(
      "href",
      "/availability/floor-plans"
    );
  });

  it("gives a Host no link to a screen only a Manager can open, and keeps the ones a Host can", () => {
    trace.value = {
      ...trace.value,
      data: {
        ...RESULT,
        times: [
          ...RESULT.times,
          time(1260, { outcome: "removed", reason: { code: "booking_paused", channel: "online" } }),
          time(1320, { outcome: "removed", reason: { code: "nonexistent_local_time" } }),
        ],
      },
    };
    renderPage(undefined, scopeOf({ isManager: false }));
    const rows = screen.getAllByRole("listitem").filter((el) => el.hasAttribute("data-outcome"));
    expect(rows).toHaveLength(5);
    // Pacing (booking rules) and no free table (floor plan) open Manager-only screens.
    const rule = /^(Edit|Open this day)/;
    expect(within(rows[1]!).queryByRole("link", { name: rule })).toBeNull();
    expect(within(rows[2]!).queryByRole("link", { name: rule })).toBeNull();
    expect(within(rows[3]!).getByRole("link", { name: rule })).toHaveAttribute(
      "href",
      "/availability/blocks"
    );
    expect(within(rows[4]!).getByRole("link", { name: rule })).toHaveAttribute(
      "href",
      "/availability/calendar?date=2026-12-04"
    );
  });

  describe("walking one request", () => {
    const button = (at: string) =>
      screen.getByRole("button", { name: `Walk ${at} through the gates` });
    const where = () => screen.getByTestId("where").textContent;
    const ENTRY = "/availability/explain?date=2026-12-04&partySize=2";

    it("opens under the row pressed, in the address, and closes again", async () => {
      renderPage();
      expect(screen.getAllByRole("button", { name: /through the gates$/ })).toHaveLength(3);
      fireEvent.click(button("7:00 PM"));

      const row = button("7:00 PM").closest("li")!;
      expect(
        await within(row).findByRole("heading", { level: 4, name: "Gate 6 of 8: Blocks" })
      ).toBeInTheDocument();
      expect(button("7:00 PM")).toHaveAttribute("aria-expanded", "true");
      expect(button("5:00 PM")).toHaveAttribute("aria-expanded", "false");
      expect(where()).toBe(`${ENTRY}&time=19:00&channel=online`);
      expect(walk.params).toHaveBeenLastCalledWith({
        venueId: "venue-1",
        date: "2026-12-04",
        time: "19:00",
        partySize: 2,
        channel: "online",
      });

      fireEvent.click(button("7:00 PM"));
      expect(screen.queryByRole("heading", { name: /^Gate/ })).not.toBeInTheDocument();
      expect(where()).toBe(ENTRY);
    });

    it("brings the walk a shared link opens into view, and leaves a pressed one where it is", () => {
      const scrolled = vi.fn();
      onTestFinished(() => {
        Reflect.deleteProperty(window.HTMLElement.prototype, "scrollIntoView");
      });
      window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
        scrolled(this.textContent);
        // As newer browsers do.
        return Promise.resolve();
      };
      renderPage(`${ENTRY}&time=19:00`);
      expect(scrolled).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^7:00 PM/));
      fireEvent.click(button("7:00 PM"));
      fireEvent.click(button("5:00 PM"));
      expect(scrolled).toHaveBeenCalledOnce();
    });

    it("keeps the walk open when it is asked as a phone booking", async () => {
      renderPage(`${ENTRY}&time=19:00`);
      fireEvent.click(await screen.findByRole("radio", { name: "Phone" }));
      expect(where()).toBe(`${ENTRY}&time=19:00&channel=phone`);
    });

    it("opens under the pressed one of two services that share a time", async () => {
      trace.value = {
        ...trace.value,
        data: {
          ...RESULT,
          times: [time(1140), time(1140, { serviceId: "svc-bar", serviceName: "Bar" })],
        },
      };
      renderPage();
      const [, bar] = screen.getAllByRole("button", { name: /through the gates$/ });
      fireEvent.click(bar!);
      expect(await screen.findAllByRole("heading", { name: /^Gate 6/ })).toHaveLength(1);
      expect(bar).toHaveAttribute("aria-expanded", "true");
      // The engine gives the request to Dinner, so the answer under Bar says whose it is.
      const note = /This walk is for Dinner\./;
      expect(screen.getByText(note)).toBeInTheDocument();
      fireEvent.click(screen.getAllByRole("button", { name: /through the gates$/ })[0]!);
      expect(screen.queryByText(note)).not.toBeInTheDocument();
    });

    it("still walks a shared link's time that the day does not offer", async () => {
      renderPage(`${ENTRY}&time=23:10`);
      const section = screen.getByRole("region", { name: "Walk 11:10 PM through the gates" });
      expect(
        await within(section).findByRole("heading", { name: "Gate 6 of 8: Blocks" })
      ).toBeInTheDocument();
      const close = within(section).getByRole("button", { name: "Close the walk" });
      close.focus();
      fireEvent.click(close);
      // The button goes with its walk, so focus has to land somewhere that stays.
      expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
      expect(screen.queryByRole("heading", { name: /^Gate/ })).not.toBeInTheDocument();
      expect(where()).toBe(ENTRY);
    });

    it("opens from an old link to the walk's own page", async () => {
      renderPage("/availability/explain/walk?date=2026-12-04&time=19:00&partySize=2&channel=phone");
      expect(where()).toBe(`${ENTRY}&time=19:00&channel=phone`);
      expect(await screen.findByRole("heading", { name: /^Gate 6/ })).toBeInTheDocument();
    });
  });

  it("says when the hours could not be read, with a retry, instead of waiting on them", () => {
    const refresh = vi.fn();
    renderPage(undefined, scopeOf({ state: null, load: "error", loadError: "boom", refresh }));
    expect(screen.getByText("Couldn't load availability")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: /./ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalled();
  });

  it("announces the rules still loading as a status region", () => {
    renderPage(undefined, scopeOf({ state: null, load: "loading" }));
    expect(screen.getByRole("status", { name: "Loading content" })).toBeInTheDocument();
  });

  it("says when the venue is closed all day", () => {
    trace.value = { ...trace.value, data: { ...RESULT, times: [] } };
    renderPage();
    expect(screen.getByText("Closed all day, so there are no times to explain.")).toBeVisible();
  });

  it("shows a loading state", () => {
    trace.value = { ...trace.value, data: undefined, isLoading: true };
    renderPage();
    expect(screen.getByRole("status", { name: "Checking every time on this day" })).toBeVisible();
  });

  it("shows an error with a retry", () => {
    trace.value = { ...trace.value, data: undefined, error: new Error("boom") };
    renderPage();
    expect(screen.getByText("Couldn't explain this day")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("has no axe violations", async () => {
    renderPage();
    const results = await axe(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
