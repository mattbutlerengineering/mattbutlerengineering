import { describe, it, expect } from "vitest";
import type { AvailabilityDaySummary, DaySchedule, OperatingHours } from "@mbe/types";
import { hasOperatingHours } from "../components/booking-widget/hasOperatingHours.js";
import {
  deriveVenueOpenState,
  openStateOnDay,
  type DeriveVenueOpenStateInput,
} from "./venueOpenState.js";

const LA = "America/Los_Angeles";

/**
 * UTC instant for a Pacific Daylight Time wall-clock (UTC−7, in force from
 * 2026-03-08 to 2026-11-01). Sun 2026-08-30 … Sat 2026-09-05 is the fixture week;
 * 2026-08-31 is a Monday.
 */
const pdt = (local: string): Date => new Date(`${local}:00-07:00`);

const MON_10 = pdt("2026-08-31T10:00");
const MON_12 = pdt("2026-08-31T12:00");

const MON_EVENING: DaySchedule = { open: "17:00", close: "22:00" };
const FRI_OVERNIGHT: DaySchedule = { open: "18:00", close: "02:00" };

function derive(
  operatingHours: OperatingHours | null | undefined,
  now: Date,
  overrides: Partial<Omit<DeriveVenueOpenStateInput, "operatingHours" | "now">> = {}
) {
  return deriveVenueOpenState({ operatingHours, ianaTimezone: LA, now, ...overrides });
}

describe("deriveVenueOpenState", () => {
  describe("unset", () => {
    const unsetFixtures: ReadonlyArray<[string, OperatingHours | null | undefined]> = [
      ["null", null],
      ["undefined", undefined],
      ["an empty object", {}],
      [
        "every configured day closed",
        {
          monday: { open: "09:00", close: "22:00", closed: true },
          tuesday: { open: "09:00", close: "22:00", closed: true },
        },
      ],
    ];

    it.each(unsetFixtures)("is unset for %s, agreeing with hasOperatingHours", (_, hours) => {
      expect(hasOperatingHours(hours)).toBe(false);
      expect(derive(hours, MON_12)).toEqual({ state: "unset" });
    });

    it("is unset when the only non-closed days are malformed (diverging from hasOperatingHours)", () => {
      const hours: OperatingHours = { monday: { open: "9am", close: "22:00" } };
      expect(hasOperatingHours(hours)).toBe(true);
      expect(derive(hours, MON_12)).toEqual({ state: "unset" });
    });
  });

  describe("open", () => {
    const monday: OperatingHours = { monday: { open: "11:00", close: "22:00" } };

    it("is open mid-window with the closing time", () => {
      expect(derive(monday, MON_12)).toEqual({ state: "open", closesAt: "22:00" });
    });

    it("treats the window as half-open [open, close)", () => {
      expect(derive(monday, pdt("2026-08-31T11:00"))).toEqual({ state: "open", closesAt: "22:00" });
      expect(derive(monday, pdt("2026-08-31T22:00"))?.state).not.toBe("open");
    });

    const spillFixtures: ReadonlyArray<[string, OperatingHours]> = [
      [
        "closed",
        { friday: FRI_OVERNIGHT, saturday: { open: "09:00", close: "17:00", closed: true } },
      ],
      ["missing", { friday: FRI_OVERNIGHT }],
    ];

    it.each(spillFixtures)(
      "spills Friday's overnight window into Saturday 01:00 when Saturday is %s",
      (_, hours) => {
        expect(derive(hours, pdt("2026-09-05T01:00"))).toEqual({
          state: "open",
          closesAt: "02:00",
        });
      }
    );

    it("is not open once the overnight spill has closed", () => {
      expect(derive({ friday: FRI_OVERNIGHT }, pdt("2026-09-05T03:00"))?.state).not.toBe("open");
    });

    it("is open on the evening side of an overnight window", () => {
      expect(derive({ friday: FRI_OVERNIGHT }, pdt("2026-09-04T23:30"))).toEqual({
        state: "open",
        closesAt: "02:00",
      });
    });

    it("lets today's window win when it overlaps yesterday's overnight spill", () => {
      const hours: OperatingHours = {
        friday: FRI_OVERNIGHT,
        saturday: { open: "01:00", close: "10:00" },
      };
      expect(derive(hours, pdt("2026-09-05T01:30"))).toEqual({ state: "open", closesAt: "10:00" });
    });
  });

  describe("closed", () => {
    it("opens later today", () => {
      expect(derive({ monday: MON_EVENING }, MON_10)).toEqual({
        state: "closed",
        opensAt: "17:00",
        opensOn: null,
      });
    });

    it("skips a day marked closed", () => {
      const hours: OperatingHours = {
        monday: { open: "17:00", close: "22:00", closed: true },
        tuesday: MON_EVENING,
      };
      expect(derive(hours, MON_10)).toEqual({
        state: "closed",
        opensAt: "17:00",
        opensOn: "tuesday",
      });
    });

    it("skips missing days", () => {
      expect(derive({ friday: { open: "17:00", close: "23:00" } }, MON_10)).toEqual({
        state: "closed",
        opensAt: "17:00",
        opensOn: "friday",
      });
    });

    it("wraps to the same weekday next week", () => {
      expect(derive({ monday: MON_EVENING }, pdt("2026-08-31T23:00"))).toEqual({
        state: "closed",
        opensAt: "17:00",
        opensOn: "monday",
      });
    });
  });

  describe("opening-soon", () => {
    const leadFixtures: ReadonlyArray<[string, number, string]> = [
      ["16:01", 59, "opening-soon"],
      ["16:00", 60, "opening-soon"],
      ["15:59", 61, "closed"],
    ];

    it.each(leadFixtures)("at %s (%i minutes before a 17:00 opening) is %s", (time, _, state) => {
      expect(derive({ monday: MON_EVENING }, pdt(`2026-08-31T${time}`))).toMatchObject({
        state,
        opensAt: "17:00",
      });
    });

    it("counts the lead across midnight", () => {
      const hours: OperatingHours = { tuesday: { open: "00:30", close: "02:00" } };
      expect(derive(hours, pdt("2026-08-31T23:45"))).toEqual({
        state: "opening-soon",
        opensAt: "00:30",
      });
    });

    it("honours a shorter openingSoonMinutes", () => {
      expect(
        derive({ monday: MON_EVENING }, pdt("2026-08-31T16:01"), { openingSoonMinutes: 30 })
      ).toEqual({ state: "closed", opensAt: "17:00", opensOn: null });
    });
  });

  describe("time zone", () => {
    // Sun 17:30 PDT in Los Angeles; Mon 01:30 BST in London.
    const now = new Date("2026-08-31T00:30:00Z");
    const hours: OperatingHours = { sunday: MON_EVENING };

    it("reads the venue zone, not the machine zone", () => {
      expect(derive(hours, now, { ianaTimezone: "America/Los_Angeles" })).toEqual({
        state: "open",
        closesAt: "22:00",
      });
      expect(derive(hours, now, { ianaTimezone: "Europe/London" })).toEqual({
        state: "closed",
        opensAt: "17:00",
        opensOn: "sunday",
      });
    });

    it.each([["Mars/Olympus"], [""], [undefined], [null]])(
      "returns null without throwing for the unusable zone %j",
      (ianaTimezone) => {
        expect(() => derive(hours, now, { ianaTimezone })).not.toThrow();
        expect(derive(hours, now, { ianaTimezone })).toBeNull();
      }
    );
  });

  describe("malformed days", () => {
    const malformedFixtures: ReadonlyArray<[string, DaySchedule]> = [
      ["hour 25", { open: "25:00", close: "22:00" }],
      ["12-hour text", { open: "9am", close: "22:00" }],
      ["unpadded digits", { open: "7:5", close: "22:00" }],
      ["a malformed close", { open: "11:00", close: "9pm" }],
      ["open equal to close", { open: "17:00", close: "17:00" }],
    ];

    it.each(malformedFixtures)("skips a Monday with %s and names Tuesday", (_, monday) => {
      expect(derive({ monday, tuesday: MON_EVENING }, MON_10)).toEqual({
        state: "closed",
        opensAt: "17:00",
        opensOn: "tuesday",
      });
    });
  });

  describe("DST", () => {
    describe("spring-forward (2026-03-08, 02:00 PST → 03:00 PDT)", () => {
      const instants: ReadonlyArray<[string, Date]> = [
        ["01:30 PST", new Date("2026-03-08T09:30:00Z")],
        ["03:30 PDT", new Date("2026-03-08T10:30:00Z")],
      ];

      it.each(instants)("is closed until 09:00 at %s", (_, now) => {
        expect(derive({ sunday: { open: "09:00", close: "17:00" } }, now)).toEqual({
          state: "closed",
          opensAt: "09:00",
          opensOn: null,
        });
      });

      it.each(instants)("is open inside a 01:00–05:00 window at %s", (_, now) => {
        expect(derive({ sunday: { open: "01:00", close: "05:00" } }, now)).toEqual({
          state: "open",
          closesAt: "05:00",
        });
      });
    });

    describe("fall-back (2026-11-01, 02:00 PDT → 01:00 PST)", () => {
      const instants: ReadonlyArray<[string, Date]> = [
        ["01:30 PDT", new Date("2026-11-01T08:30:00Z")],
        ["01:30 PST", new Date("2026-11-01T09:30:00Z")],
      ];

      it.each(instants)("is closed until 10:00 at %s", (_, now) => {
        expect(derive({ sunday: { open: "10:00", close: "22:00" } }, now)).toEqual({
          state: "closed",
          opensAt: "10:00",
          opensOn: null,
        });
      });
    });
  });

  it("does not mutate the input hours", () => {
    const hours: OperatingHours = Object.freeze({
      monday: Object.freeze({ open: "11:00", close: "22:00" }),
    });
    const before = JSON.parse(JSON.stringify(hours)) as OperatingHours;
    expect(() => derive(hours, MON_12)).not.toThrow();
    expect(hours).toEqual(before);
  });
});

describe("openStateOnDay (#14516)", () => {
  const WEEK: OperatingHours = {
    monday: { open: "11:00", close: "23:00" },
    tuesday: { open: "11:00", close: "23:00" },
  };
  const service = (opensAt: number, closesAt: number) => ({
    venueServiceId: `vs-${opensAt}`,
    name: "Service",
    opensAt,
    lastSeatingAt: closesAt - 60,
    closesAt,
  });
  const venueClosed = (from: number, to: number) => ({
    ruleId: `r-${from}`,
    targetKind: "venue" as const,
    from,
    to,
  });
  const day = (over: Partial<AvailabilityDaySummary> = {}): AvailabilityDaySummary => ({
    serviceDate: "2026-08-31",
    label: "Regular",
    scheduleId: null,
    serviceCount: 1,
    closures: [],
    bookingOpen: { online: true, phone: true, waitlist: true },
    services: [service(660, 1380)],
    ...over,
  });
  const at = (local: string, summary: AvailabilityDaySummary | null) => {
    const now = pdt(local);
    return openStateOnDay({ weekly: derive(WEEK, now), day: summary, now, ianaTimezone: LA });
  };
  const CLOSED_TODAY = { state: "closed", opensAt: null, opensOn: null };

  it("keeps the weekly state until the day is known", () => {
    expect(at("2026-08-31T12:00", null)).toEqual({ state: "open", closesAt: "23:00" });
    expect(at("2026-08-31T12:00", day({ services: undefined }))).toEqual({
      state: "open",
      closesAt: "23:00",
    });
  });

  it("closes when staff close early", () => {
    const early = day({ closures: [venueClosed(1260, 2880)] });
    expect(at("2026-08-31T20:00", early)).toEqual({ state: "open", closesAt: "21:00" });
    expect(at("2026-08-31T22:00", early)).toEqual(CLOSED_TODAY);
  });

  it("follows the day's special hours", () => {
    const holiday = day({ label: "Special hours", services: [service(720, 960)] });
    expect(at("2026-08-31T11:30", holiday)).toEqual({ state: "opening-soon", opensAt: "12:00" });
    expect(at("2026-08-31T13:00", holiday)).toEqual({ state: "open", closesAt: "16:00" });
    expect(at("2026-08-31T18:00", holiday)).toEqual(CLOSED_TODAY);
  });

  it("reopens after a closure in the middle of the day", () => {
    const afternoon = day({ closures: [venueClosed(840, 1020)] });
    expect(at("2026-08-31T14:00", afternoon)).toEqual({
      state: "closed",
      opensAt: "17:00",
      opensOn: null,
    });
    expect(at("2026-08-31T18:00", afternoon)).toEqual({ state: "open", closesAt: "23:00" });
  });

  it("stays open between two services, as the weekly hours do", () => {
    const split = day({ services: [service(1020, 1380), service(660, 900)] });
    expect(at("2026-08-31T15:30", split)).toEqual({ state: "open", closesAt: "23:00" });
  });

  describe("with one service closed for part of the day", () => {
    const LUNCH = service(660, 900);
    const DINNER = service(1020, 1380);
    const closed = (of: { venueServiceId: string }, from: number, to: number) => ({
      ...venueClosed(from, to),
      targetKind: "service" as const,
      venueServiceId: of.venueServiceId,
    });

    it("closes when the service that is running closes early", () => {
      const early = day({ services: [LUNCH, DINNER], closures: [closed(DINNER, 1140, 2880)] });
      expect(at("2026-08-31T18:00", early)).toEqual({ state: "open", closesAt: "19:00" });
      expect(at("2026-08-31T20:00", early)).toEqual(CLOSED_TODAY);
    });

    it("stays open while another service runs", () => {
      const bar = service(660, 1380);
      const kitchen = day({ services: [bar, DINNER], closures: [closed(DINNER, 1140, 2880)] });
      expect(at("2026-08-31T20:00", kitchen)).toEqual({ state: "open", closesAt: "23:00" });
    });

    it("reopens with the next service", () => {
      const lunchCut = day({ services: [LUNCH, DINNER], closures: [closed(LUNCH, 780, 2880)] });
      expect(at("2026-08-31T12:00", lunchCut)).toEqual({ state: "open", closesAt: "13:00" });
      expect(at("2026-08-31T13:30", lunchCut)).toEqual({
        state: "closed",
        opensAt: "17:00",
        opensOn: null,
      });
      expect(at("2026-08-31T18:00", lunchCut)).toEqual({ state: "open", closesAt: "23:00" });
    });
  });

  describe("with a middle service closed all day (#14524)", () => {
    const LUNCH = service(660, 900);
    const TEA = service(900, 1020);
    const DINNER = service(1020, 1380);
    // The API drops a wholly closed service from `services`; its closure keeps the service's hours.
    const teaClosed = {
      ...venueClosed(TEA.opensAt, TEA.closesAt),
      targetKind: "service" as const,
      venueServiceId: TEA.venueServiceId,
    };
    const noTea = day({ services: [LUNCH, DINNER], closures: [teaClosed] });

    it("reads closed, opening with dinner, while the closed service would have run", () => {
      expect(at("2026-08-31T15:30", noTea)).toEqual({
        state: "closed",
        opensAt: "17:00",
        opensOn: null,
      });
    });

    it("keeps the gap between two services open when the closed service does not run that day", () => {
      const brunchClosed = {
        ...venueClosed(0, 2880),
        targetKind: "service" as const,
        venueServiceId: "vs-brunch",
      };
      const split = day({ services: [LUNCH, DINNER], closures: [brunchClosed] });
      expect(at("2026-08-31T15:30", split)).toEqual({ state: "open", closesAt: "23:00" });
    });

    it("is open again once dinner starts", () => {
      expect(at("2026-08-31T18:00", noTea)).toEqual({ state: "open", closesAt: "23:00" });
    });
  });

  it("ignores a closure of some tables", () => {
    const patio = day({ closures: [{ ...venueClosed(0, 2880), targetKind: "tables" }] });
    expect(at("2026-08-31T12:00", patio)).toEqual({ state: "open", closesAt: "23:00" });
  });

  it("reads a service that runs past midnight", () => {
    const late = day({ services: [service(660, 1560)] });
    expect(at("2026-08-31T22:00", late)).toEqual({ state: "open", closesAt: "02:00" });
    expect(at("2026-09-01T01:00", late)).toEqual({ state: "open", closesAt: "02:00" });
  });

  it("says when the venue opens next once the day's normal hours are over", () => {
    expect(at("2026-08-31T23:30", day())).toEqual({
      state: "closed",
      opensAt: "11:00",
      opensOn: "tuesday",
    });
  });

  it("reads closed all day on a closed day", () => {
    expect(at("2026-08-31T12:00", day({ label: "Closed", services: [] }))).toEqual(CLOSED_TODAY);
  });
});
