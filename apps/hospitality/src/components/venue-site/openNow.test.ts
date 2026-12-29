import { describe, it, expect } from "vitest";
import type { OperatingHours } from "@mbe/types";
import { getOpenStatus } from "./openNow.js";

const hours: OperatingHours = {
  monday: { open: "11:00", close: "22:00" },
  tuesday: { open: "11:00", close: "22:00" },
  wednesday: { open: "00:00", close: "00:00", closed: true },
  thursday: { open: "11:00", close: "22:00" },
  friday: { open: "17:00", close: "01:00" },
  saturday: { open: "17:00", close: "01:00" },
};

describe("getOpenStatus", () => {
  it("is open with the closing time, read in the venue's timezone", () => {
    // 2026-12-14 is a Monday. 19:00Z = 14:00 in New York, 11:00 in LA (open both), 04:00 next day in Tokyo.
    const now = new Date("2026-12-14T19:00:00Z");
    expect(getOpenStatus(hours, "America/New_York", now)).toEqual({
      state: "open",
      closesAt: "22:00",
    });
    // Same instant in Tokyo is Tuesday 04:00: closed, opens Tuesday 11:00 (same local day).
    expect(getOpenStatus(hours, "Asia/Tokyo", now)).toEqual({
      state: "closed",
      nextOpen: { day: "tuesday", time: "11:00", daysAhead: 0 },
    });
  });

  it("treats an overnight shift as open after midnight", () => {
    // Saturday 00:30 New York = Friday's 17:00-01:00 shift still running.
    const now = new Date("2026-12-19T05:30:00Z");
    expect(getOpenStatus(hours, "America/New_York", now)).toEqual({
      state: "open",
      closesAt: "01:00",
    });
  });

  it("is closed after the overnight shift ends", () => {
    // Saturday 01:30 New York; Saturday opens 17:00 same day.
    const now = new Date("2026-12-19T06:30:00Z");
    expect(getOpenStatus(hours, "America/New_York", now)).toEqual({
      state: "closed",
      nextOpen: { day: "saturday", time: "17:00", daysAhead: 0 },
    });
  });

  it("skips closed and missing days for the next opening", () => {
    // Tuesday 23:00 New York: Wednesday closed, Thursday 11:00 is 2 days ahead.
    const now = new Date("2026-12-16T04:00:00Z");
    expect(getOpenStatus(hours, "America/New_York", now)).toEqual({
      state: "closed",
      nextOpen: { day: "thursday", time: "11:00", daysAhead: 2 },
    });
  });

  it("is not off by an hour across a DST change", () => {
    // US spring-forward Sunday 2026-03-08. Monday 2026-03-09 15:30Z = 11:30 EDT (open), 10:30 would be closed.
    expect(getOpenStatus(hours, "America/New_York", new Date("2026-03-09T15:30:00Z"))).toEqual({
      state: "open",
      closesAt: "22:00",
    });
    expect(getOpenStatus(hours, "America/New_York", new Date("2026-03-09T14:30:00Z"))).toEqual({
      state: "closed",
      nextOpen: { day: "monday", time: "11:00", daysAhead: 0 },
    });
    // Fall-back Sunday 2026-11-01. Monday 2026-11-02 16:30Z = 11:30 EST (open).
    expect(getOpenStatus(hours, "America/New_York", new Date("2026-11-02T16:30:00Z")).state).toBe(
      "open"
    );
    expect(getOpenStatus(hours, "America/New_York", new Date("2026-11-02T15:30:00Z")).state).toBe(
      "closed"
    );
  });

  it("is closed with no nextOpen when there are no usable hours", () => {
    const now = new Date("2026-12-14T19:00:00Z");
    expect(getOpenStatus(null, "America/New_York", now)).toEqual({ state: "closed" });
    expect(getOpenStatus({}, "America/New_York", now)).toEqual({ state: "closed" });
    expect(getOpenStatus({ monday: { open: "", close: "" } }, "America/New_York", now)).toEqual({
      state: "closed",
    });
  });

  it("does not throw on an invalid timezone", () => {
    expect(getOpenStatus(hours, "Not/AZone", new Date())).toEqual({ state: "closed" });
  });
});

describe("getOpenStatus weekly wrap", () => {
  it("finds next week's opening when only one weekday has hours", () => {
    // Monday 23:00 New York; only Monday trades, so the next opening is 7 days ahead.
    const now = new Date("2026-12-15T04:00:00Z");
    expect(
      getOpenStatus({ monday: { open: "11:00", close: "22:00" } }, "America/New_York", now)
    ).toEqual({ state: "closed", nextOpen: { day: "monday", time: "11:00", daysAhead: 7 } });
  });
});

describe("getOpenStatus date overrides", () => {
  // Monday 2026-12-14, 14:00 in New York: normally open 11:00-22:00.
  const monday = new Date("2026-12-14T19:00:00Z");

  it("is closed on a closed date even during normal weekly hours, opening the next trading day", () => {
    expect(getOpenStatus(hours, "America/New_York", monday, { "2026-12-14": [] })).toEqual({
      state: "closed",
      nextOpen: { day: "tuesday", time: "11:00", daysAhead: 1 },
    });
  });

  it("skips closed dates when finding the next opening", () => {
    // Tuesday and Wednesday (already weekly-closed) are closed: next is Thursday.
    expect(
      getOpenStatus(hours, "America/New_York", monday, { "2026-12-14": [], "2026-12-15": [] })
    ).toEqual({
      state: "closed",
      nextOpen: { day: "thursday", time: "11:00", daysAhead: 3 },
    });
  });

  it("ends an overnight shift that began on a closed date", () => {
    // Saturday 2026-12-19 00:30 NY = Friday 12-18 17:00-01:00 shift still running.
    const afterMidnight = new Date("2026-12-19T05:30:00Z");
    expect(getOpenStatus(hours, "America/New_York", afterMidnight, {})).toEqual({
      state: "open",
      closesAt: "01:00",
    });
    expect(getOpenStatus(hours, "America/New_York", afterMidnight, { "2026-12-18": [] })).toEqual({
      state: "closed",
      nextOpen: { day: "saturday", time: "17:00", daysAhead: 0 },
    });
  });

  it("reads closed dates as venue-local dates, not the viewer's", () => {
    // 2026-12-14T19:00Z is still the 14th in New York, already the 15th in Tokyo.
    expect(getOpenStatus(hours, "America/New_York", monday, { "2026-12-15": [] }).state).toBe(
      "open"
    );
  });

  it("is unchanged by an empty or omitted closed-dates list", () => {
    const open = { state: "open", closesAt: "22:00" };
    expect(getOpenStatus(hours, "America/New_York", monday)).toEqual(open);
    expect(getOpenStatus(hours, "America/New_York", monday, {})).toEqual(open);
  });

  it("uses a special-hours date's hours instead of the weekly ones", () => {
    const special = { "2026-12-14": [{ from: 720, to: 960 }] };
    // 14:00 NY is inside the special shift; 17:00 NY is past it though weekly hours run to 22:00.
    expect(getOpenStatus(hours, "America/New_York", monday, special)).toEqual({
      state: "open",
      closesAt: "16:00",
    });
    expect(
      getOpenStatus(hours, "America/New_York", new Date("2026-12-14T22:00:00Z"), special)
    ).toEqual({
      state: "closed",
      nextOpen: { day: "tuesday", time: "11:00", daysAhead: 1 },
    });
  });

  it("follows a closure in the middle of the day (#14540)", () => {
    // Open 11:00-13:00 and 17:00-22:00; it is 14:00.
    const split = {
      "2026-12-14": [
        { from: 660, to: 780 },
        { from: 1020, to: 1320 },
      ],
    };
    expect(getOpenStatus(hours, "America/New_York", monday, split)).toEqual({
      state: "closed",
      nextOpen: { day: "monday", time: "17:00", daysAhead: 0 },
    });
  });

  it("keeps a changed night open past midnight (#14540)", () => {
    // Monday runs to 01:00 instead of 22:00; it is Tuesday 00:30.
    const late = { "2026-12-14": [{ from: 660, to: 1500 }] };
    const afterMidnight = new Date("2026-12-15T05:30:00Z");
    expect(getOpenStatus(hours, "America/New_York", afterMidnight, late)).toEqual({
      state: "open",
      closesAt: "01:00",
    });
  });

  it("opens at the exact open minute and closes at the exact close minute", () => {
    const at = (iso: string) => getOpenStatus(hours, "America/New_York", new Date(iso));
    // Monday 11:00-22:00 New York (UTC-5).
    expect(at("2026-12-14T15:59:00Z")).toEqual({
      state: "closed",
      nextOpen: { day: "monday", time: "11:00", daysAhead: 0 },
    });
    expect(at("2026-12-14T16:00:00Z")).toEqual({ state: "open", closesAt: "22:00" });
    expect(at("2026-12-15T02:59:00Z")).toEqual({ state: "open", closesAt: "22:00" });
    expect(at("2026-12-15T03:00:00Z").state).toBe("closed");
    // Friday 17:00-01:00 overnight: Saturday 01:00 NY is closed, 00:59 is open.
    expect(at("2026-12-19T05:59:00Z")).toEqual({ state: "open", closesAt: "01:00" });
    expect(at("2026-12-19T06:00:00Z").state).toBe("closed");
  });
});
