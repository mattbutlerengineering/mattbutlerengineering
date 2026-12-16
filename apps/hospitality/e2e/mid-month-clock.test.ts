import { describe, expect, it } from "vitest";
import { withTimeZone } from "../src/test/with-time-zone.js";
import { dayOfNextMonth, midMonthInstant } from "./mid-month-clock.js";

/**
 * `pinMidMonth` used to pin the page's clock by parsing a local-time string
 * (`"2026-06-15T12:00:00"`, no offset). `Date` resolves that against
 * `process.env.TZ`, so on a zone far enough ahead of UTC, "noon local" lands on
 * the *previous* UTC calendar day — a day-boundary mismatch between the pinned
 * instant and `dayOfNextMonth`'s UTC-only math. This was the original theory
 * behind #12433's flake, but CI's runner is UTC, where the old string pin was
 * already byte-identical to this one, so it cannot have been the cause there;
 * the actual #12433 root cause was a read-before-settle race fixed in
 * availability-hub.spec.ts. `midMonthInstant()` is still a correctness
 * improvement in its own right — anchored to `Date.UTC`, so it never depends
 * on the runtime's local zone — kept for runs outside CI.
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
