import { describe, expect, it } from "vitest";
import { formatMinute } from "./format-minute.js";

describe("formatMinute", () => {
  it("formats midnight as 12:00 AM", () => {
    expect(formatMinute(0)).toBe("12:00 AM");
  });

  it("formats noon as 12:00 PM", () => {
    expect(formatMinute(720)).toBe("12:00 PM");
  });

  it("zero-pads single-digit minutes", () => {
    expect(formatMinute(5)).toBe("12:05 AM");
  });

  it("formats an afternoon time", () => {
    // 17:30 = 17*60 + 30 = 1050
    expect(formatMinute(1050)).toBe("5:30 PM");
  });

  it("formats the last minute before midnight", () => {
    expect(formatMinute(1439)).toBe("11:59 PM");
  });

  it("wraps a past-midnight minute (service running into the next day)", () => {
    // 1440 = exactly 24:00, i.e. the next day's 12:00 AM.
    expect(formatMinute(1440)).toBe("12:00 AM");
    // 1500 = 25:00 = next day's 1:00 AM.
    expect(formatMinute(1500)).toBe("1:00 AM");
  });

  it("wraps a two-day-max minute back to midnight", () => {
    // MINUTES_IN_TWO_DAYS (2880) is the schema's upper bound for closesAt.
    expect(formatMinute(2880)).toBe("12:00 AM");
  });
});
