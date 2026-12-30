import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  DateException,
  HolidayDecision,
  WeeklySchedule,
} from "@mbe/types";

const read = vi.hoisted(() => ({
  decisions: [] as HolidayDecision[] | undefined,
  error: null as Error | null,
  params: undefined as unknown,
}));
const access = vi.hoisted(() => ({ isManager: true }));
const viewport = vi.hoisted(() => ({ value: "desktop" as "phone" | "tablet" | "desktop" }));
const setDecision = vi.hoisted(() => vi.fn());
const clearDecision = vi.hoisted(() => vi.fn());

vi.mock("../../hooks/useHolidayDecisions.js", () => ({
  useHolidayDecisions: (params: unknown) => {
    read.params = params;
    return {
      data: read.decisions,
      isLoading: read.decisions === undefined && read.error === null,
      error: read.error,
      refetch: vi.fn(),
    };
  },
  useSetHolidayDecision: () => ({ mutateAsync: setDecision, isPending: false }),
  useClearHolidayDecision: () => ({ mutateAsync: clearDecision, isPending: false }),
}));
vi.mock("../../hooks/useIsManager.js", () => ({
  useManagerAccess: () => {
    throw new Error("WeekChanges takes the role as a prop; it must not read Team itself");
  },
}));
vi.mock("../../hooks/useViewport.js", () => ({ useViewport: () => viewport.value }));
vi.mock("../../hooks/useNow.js", () => ({ useNow: () => new Date("2026-11-23T20:00:00Z") }));

import { VenueContext, type VenueContextValue } from "../../contexts/venue-context-object.js";
import { WeekChanges } from "./WeekChanges.js";

const VENUE = {
  selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
} as VenueContextValue;

const closure = (
  id: string,
  startsOn: string,
  endsOn = startsOn,
  extra: Record<string, unknown> = {}
): AvailabilityBlock =>
  ({
    id,
    targetKind: "venue",
    startsOn,
    endsOn,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "manual",
    ...extra,
  }) as AvailabilityBlock;

const specialHours = (id: string, date: string): DateException => ({
  id,
  kind: "different_hours",
  startsOn: date,
  endsOn: date,
  source: "manual",
  services: {
    version: 1,
    services: [
      {
        venueServiceId: "vs-dinner",
        opensAt: 1020,
        lastSeatingAt: 1260,
        closesAt: 1320,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online", "phone"],
      },
    ],
  },
});

const schedule = (id: string, fields: Partial<WeeklySchedule> = {}): WeeklySchedule => ({
  id,
  name: id,
  isDefault: false,
  archivedAt: null,
  ...fields,
});

const dinnerOn = (weekdays: readonly number[]): AvailabilityConfigV2["weeklyScheduleServices"] =>
  weekdays.map((weekday) => ({
    id: `wss-${weekday}`,
    weeklyScheduleId: schedule("Regular", { isDefault: true }).id,
    venueServiceId: "vs-dinner",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1260,
    closesAt: 1350,
    seating: { version: 1, interval: 30 },
    bookingTypes: ["online"],
  }));

const config = (fields: Partial<AvailabilityConfigV2> = {}): AvailabilityConfigV2 => ({
  venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
  weeklySchedules: [schedule("Regular", { isDefault: true })],
  weeklyScheduleServices: dinnerOn([0, 1, 2, 3, 4, 5, 6]),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
  ...fields,
});

const decided = (serviceDate: string): HolidayDecision => ({
  serviceDate,
  decision: "open_as_usual",
  createdAt: "2026-11-01T00:00:00Z",
});

function renderWeek(cfg: AvailabilityConfigV2 = config()) {
  const onOpenDay = vi.fn();
  const onPlanHolidays = vi.fn();
  const element = () => (
    <VenueContext value={VENUE}>
      <ToastProvider>
        <main>
          <WeekChanges
            venueId="venue-1"
            config={cfg}
            onOpenDay={onOpenDay}
            onPlanHolidays={onPlanHolidays}
            isManager={access.isManager}
          />
        </main>
      </ToastProvider>
    </VenueContext>
  );
  const view = render(element());
  const refetched = (decisions: HolidayDecision[]) => {
    read.decisions = decisions;
    view.rerender(element());
  };
  const refetchFailed = () => {
    read.error = new Error("down");
    view.rerender(element());
  };
  return { onOpenDay, onPlanHolidays, view, refetched, refetchFailed };
}

const section = () => screen.getByRole("region", { name: "Next 7 days" });

describe("WeekChanges", () => {
  beforeEach(() => {
    read.decisions = [decided("2026-11-26")];
    read.error = null;
    access.isManager = true;
    viewport.value = "desktop";
    setDecision.mockReset().mockResolvedValue(decided("2026-11-26"));
    clearDecision.mockReset().mockResolvedValue(undefined);
  });

  it("renders nothing when nothing changes in the next seven days", () => {
    renderWeek();
    expect(screen.queryByRole("region", { name: "Next 7 days" })).toBeNull();
  });

  it("reads holiday decisions with the same params as the holiday nudge", () => {
    renderWeek();
    expect(read.params).toEqual({ venueId: "venue-1", from: "2026-11-23", to: "2027-11-23" });
  });

  it("starts the day after the current service date, and ends six days later", () => {
    renderWeek(
      config({
        availabilityBlocks: [
          closure("today", "2026-11-23"),
          closure("last", "2026-11-30"),
          closure("after", "2026-12-01"),
        ],
      })
    );
    const rows = within(section()).getAllByRole("button");
    expect(rows.map((r) => r.textContent)).toEqual([
      "Tue, Nov 24 · Reopens",
      "Mon, Nov 30 · Closed",
    ]);
  });

  it("reads a closure in the venue's format and opens its first date", () => {
    const { onOpenDay } = renderWeek(
      config({ availabilityBlocks: [closure("c1", "2026-11-27", "2026-11-28")] })
    );
    fireEvent.click(within(section()).getByRole("button", { name: /Fri, Nov 27 to Sat, Nov 28/ }));
    expect(onOpenDay).toHaveBeenCalledWith("2026-11-27");
    expect(within(section()).getByText("Fri, Nov 27 to Sat, Nov 28 · Closed")).toBeTruthy();
  });

  it("names a closure that ends early by its time", () => {
    renderWeek(
      config({
        availabilityBlocks: [
          closure("c1", "2026-11-25", "2026-11-25", {
            window: { version: 1, from: 1260, to: 2880 },
          }),
        ],
      })
    );
    expect(within(section()).getByText("Wed, Nov 25 · Closing early · 9:00 PM")).toBeTruthy();
  });

  it("shows one reopen row when a chain of closures ends on one date", () => {
    const { onOpenDay } = renderWeek(
      config({
        availabilityBlocks: [
          closure("c1", "2026-11-24", "2026-11-25"),
          closure("c2", "2026-11-25", "2026-11-26"),
        ],
      })
    );
    const reopen = within(section()).getAllByText("Fri, Nov 27 · Reopens");
    expect(reopen).toHaveLength(1);
    fireEvent.click(reopen[0]!);
    expect(onOpenDay).toHaveBeenCalledWith("2026-11-27");
  });

  it("reopens on the next day the venue has hours, not a day it never opens (#14836)", () => {
    renderWeek(
      config({
        // Closed Thursday to Saturday; the venue never opens on Sundays or Mondays.
        weeklyScheduleServices: dinnerOn([2, 3, 4, 5, 6]),
        availabilityBlocks: [closure("c1", "2026-11-26", "2026-11-28")],
      })
    );
    expect(within(section()).queryByText(/Nov 29 · Reopens/)).toBeNull();
    expect(within(section()).queryByText(/Nov 30 · Reopens/)).toBeNull();
  });

  it("says a closure that ran up to a day the venue never opens is over (#14836)", () => {
    renderWeek(
      config({
        // Tuesday to Wednesday closed, never open Thursdays: back on Friday.
        weeklyScheduleServices: dinnerOn([0, 1, 2, 3, 5, 6]),
        availabilityBlocks: [closure("c1", "2026-11-24", "2026-11-25")],
      })
    );
    expect(
      within(section())
        .getAllByText(/Reopens$/)
        .map((r) => r.textContent)
    ).toEqual(["Fri, Nov 27 · Reopens"]);
  });

  it("reads special hours with their range and opens the date", () => {
    const { onOpenDay } = renderWeek(
      config({ dateExceptions: [specialHours("s1", "2026-11-25")] })
    );
    const row = within(section()).getByText(/^Wed, Nov 25 · Special hours · 5:00 PM – 10:00 PM$/);
    fireEvent.click(row);
    expect(onOpenDay).toHaveBeenCalledWith("2026-11-25");
  });

  it("collapses more than four rows behind Show N more", () => {
    const dates = ["24", "25", "26", "27", "28", "29"].map((d) => `2026-11-${d}`);
    renderWeek(config({ availabilityBlocks: dates.map((d) => closure(`c${d}`, d, "2026-11-29")) }));
    expect(within(section()).getAllByRole("button", { name: /show the day$/ })).toHaveLength(4);
    fireEvent.click(within(section()).getByRole("button", { name: /^Show \d+ more$/ }));
    const rows = within(section()).getAllByRole("button", { name: /show the day$/ });
    expect(rows.length).toBeGreaterThan(4);
  });

  it("on a phone, collapses to one short count button that opens the list", () => {
    viewport.value = "phone";
    renderWeek(config({ availabilityBlocks: [closure("c1", "2026-11-25")] }));
    const count = within(section()).getByRole("button", { name: "2 changes in the next 7 days" });
    fireEvent.click(count);
    expect(within(section()).getByText("Wed, Nov 25 · Closed")).toBeTruthy();
  });

  describe("holidays", () => {
    beforeEach(() => {
      read.decisions = [];
    });

    const holidayRow = () =>
      screen.getByRole("group", { name: "Thu, Nov 26 · Thanksgiving isn't planned yet" });

    it("offers a Manager Open as usual, with a toast whose Undo takes it back", async () => {
      renderWeek();
      fireEvent.click(within(holidayRow()).getByRole("button", { name: "Open as usual" }));
      expect(setDecision).toHaveBeenCalledWith({
        venueId: "venue-1",
        serviceDate: "2026-11-26",
        decision: "open_as_usual",
      });
      expect(await screen.findByText("Thanksgiving: open as usual")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(clearDecision).toHaveBeenCalledWith({ venueId: "venue-1", serviceDate: "2026-11-26" });
      await waitFor(() => expect(screen.queryByText("Thanksgiving: open as usual")).toBeNull());
    });

    it("says Couldn't save with Retry when Open as usual fails", async () => {
      setDecision.mockRejectedValueOnce(new Error("down"));
      renderWeek();
      fireEvent.click(within(holidayRow()).getByRole("button", { name: "Open as usual" }));
      expect(await within(holidayRow()).findByText("Couldn't save.")).toBeTruthy();
      const retry = within(holidayRow()).getByRole("button", { name: "Retry" });
      await waitFor(() => expect(retry).toHaveFocus());
      fireEvent.click(retry);
      await waitFor(() => expect(setDecision).toHaveBeenCalledTimes(2));
    });

    it("keeps pending until refetched and moves focus when leaving", async () => {
      const { refetched, refetchFailed } = renderWeek(
        config({ availabilityBlocks: [closure("c1", "2026-11-28")] })
      );
      const button = within(holidayRow()).getByRole("button", { name: "Open as usual" });
      button.focus();
      fireEvent.click(button);
      await screen.findByText("Thanksgiving: open as usual");
      refetchFailed();
      expect(within(holidayRow()).getByRole("button", { name: "Open as usual" })).toBeTruthy();
      refetched([decided("2026-11-26")]);
      expect(screen.queryByText(/isn't planned yet/)).toBeNull();
    });

    it("sends Plan to the holiday planner", () => {
      const { onPlanHolidays } = renderWeek();
      fireEvent.click(within(holidayRow()).getByRole("button", { name: "Plan holidays" }));
      expect(onPlanHolidays).toHaveBeenCalledTimes(1);
    });

    it("shows a Host no holiday rows, while day rows still work", () => {
      access.isManager = false;
      const { onOpenDay } = renderWeek(
        config({ availabilityBlocks: [closure("c1", "2026-11-24")] })
      );
      expect(screen.queryByText(/isn't planned yet/)).toBeNull();
      fireEvent.click(within(section()).getByText("Tue, Nov 24 · Closed"));
      expect(onOpenDay).toHaveBeenCalledWith("2026-11-24");
    });
  });
});
