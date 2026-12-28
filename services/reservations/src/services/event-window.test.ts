import { describe, expect, it } from "vitest";
import { eventWindow } from "./event-window.js";

describe("eventWindow for an event that runs past midnight (#14423)", () => {
  const date = new Date("2026-06-12T00:00:00.000Z");
  const ianaTimezone = "America/New_York";

  it.each([
    ["00:00", "2026-06-13T04:00:00.000Z"],
    ["01:30", "2026-06-13T05:30:00.000Z"],
  ])("holds the tables from 7 PM until %s the next day", (endTime, end) => {
    const window = eventWindow(date, { startTime: "19:00", endTime, ianaTimezone });
    expect(window.startTime.toISOString()).toBe("2026-06-12T23:00:00.000Z");
    expect(window.endTime.toISOString()).toBe(end);
  });
});
