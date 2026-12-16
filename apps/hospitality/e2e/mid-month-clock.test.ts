import { describe, expect, it } from "vitest";
import { withTimeZone } from "../src/test/with-time-zone.js";
import { dayOfNextMonth, midMonthInstant } from "./mid-month-clock.js";

/**
 * #12433: `pinMidMonth` pins the page's clock by parsing a local-time string
 * (`"2026-06-15T12:00:00"`, no offset). `Date` resolves that against
 * `process.env.TZ`, so on a zone far enough ahead of UTC, "noon local" lands on
 * the *previous* UTC calendar day — a day-boundary mismatch between the pinned
 * instant and `dayOfNextMonth`'s UTC-only math, exactly the class of bug the
 * Hospitality E2E flake (close-primary stuck on "Choose a date") suspected.
 * `midMonthInstant()` is the pure instant `pinMidMonth` now pins to: anchored
 * to `Date.UTC`, so it never depends on the runtime's local zone.
 */
describe("midMonthInstant", () => {
  it("is noon UTC on MID_MONTH_DAY regardless of the process's local zone", () => {
    expect(midMonthInstant().toISOString()).toBe("2026-06-15T12:00:00.000Z");
  });

  describe("on a zone 14 hours ahead of UTC (east of the date line)", () => {
    withTimeZone("Pacific/Kiritimati"); // UTC+14: noon local, read naively, is prior-day UTC.

    it("still pins noon UTC on MID_MONTH_DAY, not a shifted local noon", () => {
      expect(midMonthInstant().toISOString()).toBe("2026-06-15T12:00:00.000Z");
    });
  });

  describe("on a zone behind UTC (west of Greenwich)", () => {
    withTimeZone("America/Los_Angeles"); // UTC-7/-8.

    it("still pins noon UTC on MID_MONTH_DAY", () => {
      expect(midMonthInstant().toISOString()).toBe("2026-06-15T12:00:00.000Z");
    });
  });
});

describe("dayOfNextMonth", () => {
  describe("on a zone 14 hours ahead of UTC", () => {
    withTimeZone("Pacific/Kiritimati");

    it("stays on the UTC calendar day MID_MONTH_DAY names, independent of the local zone", () => {
      expect(dayOfNextMonth(15)).toBe("2026-07-15");
    });
  });
});
