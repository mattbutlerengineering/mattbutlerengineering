import { describe, it, expect, vi, afterEach } from "vitest";
import {
  currencyMinorUnits,
  currencySymbol,
  formatCalendarDate,
  formatCount,
  formatCurrencyFromCents,
  formatCurrencyName,
  formatDurationLabel,
  formatHourLabel,
  formatInstant,
  formatLocalTime,
  formatLongDate,
  formatLongDateWithYear,
  formatServiceDate,
  formatShortDate,
  formatTimeIn,
  formatTimeZoneName,
  formatWallHour,
  formatWallHourRange,
  sameTimeZone,
} from "./format.js";

describe("formatter reuse", () => {
  afterEach(() => vi.restoreAllMocks());

  it("constructs no Intl.DateTimeFormat for a repeated calendar label", () => {
    const opts = { weekday: "short", month: "short", day: "numeric" } as const;
    const first = formatCalendarDate("2026-12-18", opts, "en-US");
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    const second = formatCalendarDate("2026-12-19", opts, "en-US");
    formatCalendarDate("2026-12-20", opts, "en-US");
    expect(spy).not.toHaveBeenCalled();
    expect(first).toBe("Fri, Dec 18");
    expect(second).toBe("Sat, Dec 19");
  });

  it("keeps formatters distinct per locale, zone and options", () => {
    const d = "2026-12-18T03:30:00Z";
    const o = { hour: "numeric", minute: "2-digit" } as const;
    expect(formatInstant(d, o, "en-US", "America/New_York")).toBe("10:30 PM");
    expect(formatInstant(d, o, "en-US", "UTC")).toBe("3:30 AM");
    expect(formatInstant(d, o, "fr-CA", "UTC")).not.toBe("3:30 AM");
  });

  it("reuses Intl.DateTimeFormat across repeated date, time, and wall-hour calls", () => {
    // Prime each fixed-shape formatter once.
    expect(formatLocalTime("17:00", "en-US")).toBe("5:00 PM");
    expect(formatLongDate("2026-05-10", "en-US")).toBe("Sunday, May 10");
    expect(formatLongDateWithYear("2026-05-10", "en-US")).toBe("Sunday, May 10, 2026");
    expect(formatServiceDate("2026-05-10", "en-US")).toBe("Sunday, May 10");
    expect(formatShortDate("2026-05-10", "en-US")).toBe("05/10/2026");
    expect(formatTimeIn("2026-12-18T03:30:00Z", "America/New_York", "en-US")).toBe("10:30 PM");
    expect(formatWallHour(18, "en-US")).toBe("6 PM");
    expect(formatWallHourRange(18, 21, "en-US").replace(/\s/g, "")).toBe("6–9PM");
    expect(formatHourLabel(19, "en-US", false)).toBe("7 PM");
    expect(formatHourLabel(19, "en-US", true)).toBe("7");
    expect(
      formatTimeZoneName(new Date("2026-05-10T12:00:00Z"), "America/Los_Angeles", "en-US")
    ).toContain("Pacific");
    expect(sameTimeZone("US/Eastern", "America/New_York")).toBe(true);

    const spy = vi.spyOn(Intl, "DateTimeFormat");
    expect(formatLocalTime("21:30", "en-US")).toBe("9:30 PM");
    expect(formatLongDate("2026-05-11", "en-US")).toBe("Monday, May 11");
    expect(formatLongDateWithYear("2026-05-11", "en-US")).toBe("Monday, May 11, 2026");
    expect(formatServiceDate("2026-05-11", "en-US")).toBe("Monday, May 11");
    expect(formatShortDate("2026-05-11", "en-US")).toBe("05/11/2026");
    expect(formatTimeIn("2026-12-18T04:00:00Z", "America/New_York", "en-US")).toBe("11:00 PM");
    expect(formatWallHour(20, "en-US")).toBe("8 PM");
    expect(formatWallHourRange(17, 22, "en-US").replace(/\s/g, "")).toBe("5–10PM");
    expect(formatHourLabel(20, "en-US", true)).toBe("8");
    expect(
      formatTimeZoneName(new Date("2026-05-11T12:00:00Z"), "America/Los_Angeles", "en-US")
    ).toContain("Pacific");
    expect(sameTimeZone("US/Eastern", "America/New_York")).toBe(true);
    expect(spy).not.toHaveBeenCalled();

    // Invalid inputs degrade without throwing.
    expect(formatLocalTime("not-a-time", "en-US")).toBe("Invalid Date");
    expect(formatLongDate("not-a-date", "en-US")).toBe("Invalid Date");
    expect(formatTimeIn("not-an-instant", "America/New_York", "en-US")).toBe("Invalid Date");
    expect(sameTimeZone("Not/A_Zone", "Not/A_Zone")).toBe(true);
  });

  it("reuses Intl.NumberFormat, DisplayNames, and ListFormat across repeated calls", () => {
    expect(currencyMinorUnits("usd")).toBe(2);
    expect(currencySymbol("usd", "en-US")).toBe("$");
    expect(formatCurrencyFromCents(1250, "usd", "en-US")).toBe("$12.50");
    expect(formatCurrencyName("usd", "en-US")).toBe("US Dollar");
    expect(formatCount(1284, "en-US")).toBe("1,284");
    expect(formatDurationLabel(135 * 60_000, "en-US")).toContain("2");

    const numSpy = vi.spyOn(Intl, "NumberFormat");
    const dnSpy = vi.spyOn(Intl, "DisplayNames");
    const listSpy = vi.spyOn(Intl, "ListFormat");

    expect(currencyMinorUnits("USD")).toBe(2);
    expect(currencySymbol("USD", "en-US")).toBe("$");
    expect(formatCurrencyFromCents(2500, "USD", "en-US")).toBe("$25.00");
    expect(formatCurrencyName("USD", "en-US")).toBe("US Dollar");
    expect(formatCount(42, "en-US")).toBe("42");
    expect(formatDurationLabel(75 * 60_000, "en-US")).toContain("1");

    expect(numSpy).not.toHaveBeenCalled();
    expect(dnSpy).not.toHaveBeenCalled();
    expect(listSpy).not.toHaveBeenCalled();
  });
});
