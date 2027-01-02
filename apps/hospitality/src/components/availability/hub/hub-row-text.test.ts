import { describe, expect, it } from "vitest";
import type { AvailabilityBlock, AvailabilityConfigV2 } from "@mbe/types";
import type { HubRowsInput } from "./hub-rows.js";
import { hubRowTexts } from "./hub-row-text.js";
import {
  TEXT,
  THURSDAYS,
  TODAY,
  block,
  rowsOf,
  seasonal,
  specialHours,
  venue,
  window,
} from "./hub-rows-test-helpers.js";

function rowText(
  row: 1 | 2 | 3 | 4 | 5,
  config: AvailabilityConfigV2,
  rest?: Partial<HubRowsInput>
) {
  return hubRowTexts(rowsOf(config, rest), TODAY, TEXT).find((r) => r.row === row);
}

function lines(row: 1 | 2 | 3 | 4 | 5, config: AvailabilityConfigV2, rest?: Partial<HubRowsInput>) {
  return rowText(row, config, rest)?.lines.map((line) => line.text);
}

describe("hubRowTexts", () => {
  it("names the five rows in the order they win", () => {
    expect(hubRowTexts(rowsOf(venue()), TODAY, TEXT).map((r) => r.title)).toEqual([
      "Regular hours",
      "Seasonal hours",
      "Date exceptions and holidays",
      "Blocks",
      "Booking rules",
    ]);
  });

  it("gives every row its empty sentence, never an empty row", () => {
    const empty = { ...venue(), weeklyScheduleServices: [] };
    expect(lines(1, empty)).toEqual(["No regular hours yet"]);
    expect(lines(2, venue())).toEqual(["None"]);
    expect(lines(3, venue())).toEqual(["No date exceptions."]);
    expect(lines(4, venue())).toEqual(["None"]);
    expect(lines(5, venue())).toEqual(["Not set up yet"]);
  });

  describe("row 1, regular hours", () => {
    it("tabulates each weekday group with open hours and last seating apart", () => {
      const regular = rowText(1, venue());
      expect(regular?.detail).toEqual({
        kind: "week",
        tables: [
          {
            caption: null,
            rows: [
              {
                day: "Mon–Sun",
                closed: false,
                services: [
                  {
                    venueServiceId: "vs-dinner",
                    name: "Dinner",
                    hours: "5:00p–10:00p",
                    lastSeating: "last seating 9:00p",
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it("adds a labelled table for a change saved for a later date", () => {
      const later = seasonal("regular-2", "Regular", "2027-01-04", null);
      const regular = rowText(1, venue([], [], later));
      expect(regular?.detail?.kind).toBe("week");
      if (regular?.detail?.kind !== "week") return;
      expect(regular.detail.tables).toHaveLength(2);
      expect(regular.detail.tables[1]?.caption).toBe("From Jan 4");
      expect(regular.detail.tables[1]?.rows[0]?.services[0]).toMatchObject({
        hours: "5:00p–11:00p",
        lastSeating: "last seating 10:00p",
      });
    });
  });

  describe("row 2, seasonal hours", () => {
    it("lists each set as Dates and Schedule, in date order", () => {
      const config = venue(
        [],
        [],
        seasonal("summer", "Summer hours", "2026-06-01", "2026-09-15"),
        seasonal("winter", "Winter", "2026-12-01", null)
      );
      expect(rowText(2, config)?.detail).toEqual({
        kind: "seasonal",
        rows: [
          { dates: "Jun 1–Sep 15", schedule: "Summer hours", active: false },
          { dates: "from Dec 1", schedule: "Winter", active: false },
        ],
        more: 0,
      });
    });

    it("writes a one-day range as a single date", () => {
      const config = venue([], [], seasonal("nye", "New Year", "2026-12-31", "2026-12-31"));
      expect(rowText(2, config)?.detail).toMatchObject({
        kind: "seasonal",
        rows: [{ dates: "Dec 31", schedule: "New Year" }],
      });
    });

    it("marks the range that covers today", () => {
      const config = venue([], [], seasonal("winter", "Winter", "2026-11-01", "2026-12-31"));
      expect(rowText(2, config)?.detail).toMatchObject({
        kind: "seasonal",
        rows: [{ dates: "Nov 1–Dec 31", schedule: "Winter", active: true }],
      });
    });

    it("lists three sets and counts the rest", () => {
      const sets = ["a", "b", "c", "d"].map((id) => seasonal(id, id.toUpperCase()));
      expect(rowText(2, venue([], [], ...sets))?.detail).toMatchObject({ more: 1 });
    });

    it("says when a set is not used", () => {
      expect(rowText(2, venue([], [], seasonal("late", "Late night")))?.detail).toEqual({
        kind: "seasonal",
        rows: [{ dates: "not used yet", schedule: "Late night", active: false }],
        more: 0,
      });
    });
  });

  describe("row 3, date exceptions and holidays", () => {
    it("lists the next two as Date and What happens, then the holidays not planned", () => {
      const config = venue(
        [block("r-closed", { startsOn: "2026-11-26", endsOn: "2026-11-26" })],
        [specialHours("r-special", "2026-12-24")]
      );
      const holidays = Array.from({ length: 3 }, () => ({ state: { kind: "undecided" } as const }));
      const special = rowText(3, config, { holidays });
      expect(special?.detail).toEqual({
        kind: "exceptions",
        rows: [
          { date: "Nov 26", what: "Closed" },
          { date: "Dec 24", what: "Special hours" },
        ],
        holidays: "3 holidays not planned",
      });
      expect(special?.lines.map((item) => item.text)).toEqual(["3 holidays not planned"]);
    });

    it("keeps the holiday count when no date exception is set", () => {
      const holidays = [{ state: { kind: "undecided" } as const }];
      expect(lines(3, venue(), { holidays })).toEqual([
        "No date exceptions.",
        "1 holiday not planned",
      ]);
    });
  });

  describe("row 4, closures and pauses", () => {
    const pause = (rest: Record<string, unknown> = {}): AvailabilityBlock =>
      ({
        id: "r-pause",
        targetKind: "channel",
        channels: ["online"],
        startsOn: TODAY,
        endsOn: TODAY,
        repeatWeekdays: [],
        excludedDates: [],
        source: "manual",
        ...rest,
      }) as AvailabilityBlock;

    it("says how long an online pause lasts", () => {
      expect(lines(4, venue([pause()]))).toEqual(["Online booking paused until tonight ends"]);
      expect(lines(4, venue([pause({ endsOn: null })]))).toEqual([
        "Online booking paused until resumed",
      ]);
      expect(lines(4, venue([pause({ endsOn: "2026-11-20" })]))).toEqual([
        "Online booking paused until Nov 20",
      ]);
    });

    it("says when a pause that has not started will", () => {
      expect(lines(4, venue([pause({ window: window(1080) })]))).toEqual([
        "Online booking pauses at 6:00 PM",
      ]);
    });

    it("says when a pause for part of the day ends, and nothing once it has", () => {
      const lunchtime = venue([pause({ window: window(720, 840) })]);
      expect(lines(4, lunchtime, { nowMinute: 780 })).toEqual([
        "Online booking paused until 2:00 PM",
      ]);
      expect(lines(4, lunchtime, { nowMinute: 900 })).toEqual(["None"]);
    });

    it("words an online stop made for tonight as the pause", () => {
      const stop = (from: number, to = 2880) =>
        pause({ id: "r-stop", source: "tonight", window: window(from, to) });
      expect(lines(4, venue([stop(0)]))).toEqual(["Online booking paused until tonight ends"]);
      expect(lines(4, venue([stop(1080)]))).toEqual(["Online booking pauses at 6:00 PM"]);
      expect(lines(4, venue([stop(1080, 1200)]), { nowMinute: 1100 })).toEqual([
        "Online booking paused until 8:00 PM",
      ]);
    });

    it("words a closure still in force after midnight as from last night, never as today", () => {
      const late = { regularClosesAt: 1560 };
      const yesterday = { startsOn: "2026-11-11", endsOn: "2026-11-11" };
      const fromEleven = block("r-late", { ...yesterday, window: window(1380) });
      expect(lines(4, venue([fromEleven], [], late), { nowMinute: 30 })).toEqual([
        "Closed since 11:00 PM last night",
      ]);
      const patio: AvailabilityBlock = {
        id: "r-patio",
        targetKind: "section",
        sectionId: "sec-patio",
        ...yesterday,
        repeatWeekdays: [],
        excludedDates: [],
        source: "manual",
      };
      expect(lines(4, venue([patio], [], late), { nowMinute: 30 })).toEqual([
        "Patio closed since yesterday",
      ]);
      const week = block("r-week", { ...yesterday, endsOn: "2026-11-20", window: window(1380) });
      expect(lines(4, venue([week], [], late), { nowMinute: 30 })).toEqual([
        "Closed until Nov 20, since 11:00 PM last night",
      ]);
    });

    it("names a section closed until it is reopened, and never calls an unnamed one the venue", () => {
      const patio: AvailabilityBlock = {
        id: "r-patio",
        targetKind: "section",
        sectionId: "sec-patio",
        startsOn: TODAY,
        endsOn: null,
        repeatWeekdays: [],
        excludedDates: [],
        source: "manual",
      };
      expect(lines(4, venue([patio]))).toEqual(["Patio closed until reopened"]);
      expect(lines(4, venue([patio]), { sectionNames: new Map() })).toEqual([
        "A section closed until reopened",
      ]);
    });

    it("says what is closed now, then the next closure", () => {
      const config = venue([
        block("r-today"),
        block("r-next", { startsOn: "2026-11-26", endsOn: "2026-11-26" }),
      ]);
      expect(lines(4, config)).toEqual(["Closed today", "Next: Nov 26 Closed"]);
    });

    it("says a repeating closure's days and end, and a part of a day", () => {
      const mondays: AvailabilityBlock = {
        id: "r-mondays",
        targetKind: "section",
        sectionId: "sec-patio",
        startsOn: "2026-12-01",
        endsOn: "2027-03-01",
        repeatWeekdays: [1],
        excludedDates: [],
        source: "manual",
      };
      expect(lines(4, venue([mondays]))).toEqual([
        "Next: Dec 7 Patio closed, every Mon until Mar 1",
      ]);
      const early = block("r-early", {
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
        window: window(960),
      });
      expect(lines(4, venue([early]))).toEqual(["Next: Dec 24 Closed, from 4:00 PM"]);
      expect(lines(4, venue([block("r-thu", { ...THURSDAYS, window: window(0, 900) })]))).toEqual([
        "Closed every Thu until Feb 28, 12:00 AM–3:00 PM",
      ]);
    });

    it("words booking channels that are off and tables that are blocked", () => {
      const phone = pause({ id: "r-phone", channels: ["phone", "waitlist"] });
      expect(lines(4, venue([phone]))).toEqual(["Phone booking and Waitlist off today"]);
      const tables: AvailabilityBlock = {
        id: "r-tables",
        targetKind: "table",
        tableIds: ["t1", "t2"],
        startsOn: TODAY,
        endsOn: TODAY,
        repeatWeekdays: [],
        excludedDates: [],
        source: "manual",
      };
      expect(lines(4, venue([tables]))).toEqual(["2 tables blocked today"]);
    });

    it("lists a change made for tonight", () => {
      const early = block("r-tonight", { source: "tonight", window: window(1260, 2880) });
      expect(lines(4, venue([early]))).toEqual(["Closing early tonight at 9:00 PM"]);
    });
  });

  it("row 5 reads the booking rules that are set", () => {
    const settings = { maxAdvanceBooking: 60, minAdvanceBooking: 2, maxPartySize: 8 };
    expect(lines(5, venue(), { settings })).toEqual([
      "Up to 60 days ahead · 2 hours notice · parties up to 8 online",
    ]);
  });
});
