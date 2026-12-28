import { describe, expect, it } from "vitest";
import type { AvailabilityBlock } from "@mbe/types";
import { DINNER_CONFIG, DINNER_TZ } from "./dinner-config.fixture.js";
import {
  blockedTableIds,
  bookingMinuteOnServiceDay,
  isTonightOnlyWaitlistClosure,
  pausedTableIdsAt,
  waitlistClosingRule,
} from "./tonight-blocks.js";

const block = (
  over: Partial<Extract<AvailabilityBlock, { targetKind: "table" }>> = {}
): AvailabilityBlock => ({
  id: "r1",
  targetKind: "table",
  tableIds: ["t1", "t2"],
  startsOn: "2026-10-23",
  endsOn: "2026-10-23",
  repeatWeekdays: [],
  excludedDates: [],
  window: { version: 1, from: 0, to: 2880 },
  source: "tonight",
  ...over,
});

// 2026-10-22 is a Thursday, 2026-10-23 a Friday; service runs 17:00 to 02:00.
const minuteOn = (serviceDate: string, date: string, time: string) =>
  bookingMinuteOnServiceDay(DINNER_CONFIG, DINNER_TZ, serviceDate, date, time);

describe("pausedTableIdsAt (#14413)", () => {
  const tables = [
    { id: "t1", sectionId: null },
    { id: "t2", sectionId: null },
    { id: "p1", sectionId: "patio" },
  ];
  const band = { ruleId: "r1", targetKind: "tables" as const, from: 1080, to: 1140 };
  const paused = (closures: object[], minute: number, blocks = [block()]) =>
    [...pausedTableIdsAt(closures as never, blocks, tables, minute)].sort();

  it("lists the tables of a pause from its start until just before its end", () => {
    expect(paused([band], 1079)).toEqual([]);
    expect(paused([band], 1080)).toEqual(["t1", "t2"]);
    expect(paused([band], 1140)).toEqual([]);
  });

  it("lists every table in a paused section", () => {
    expect(paused([{ ...band, ruleId: "s1", sectionId: "patio" }], 1100, [])).toEqual(["p1"]);
  });

  it("ignores closures that are not about tables", () => {
    expect(paused([{ ...band, targetKind: "booking", bookingTypes: ["online"] }], 1100)).toEqual(
      []
    );
  });
});

describe("bookingMinuteOnServiceDay", () => {
  it("reads the time on the service day itself", () => {
    expect(minuteOn("2026-10-23", "2026-10-23", "19:30")).toBe(1170);
  });

  it("reads an after-midnight time as the previous day's service while it still runs", () => {
    expect(minuteOn("2026-10-22", "2026-10-23", "00:30")).toBe(1470);
    expect(minuteOn("2026-10-23", "2026-10-23", "00:30")).toBeNull();
  });

  it("gives an evening time on the next date to that date, not to tonight", () => {
    expect(minuteOn("2026-10-22", "2026-10-23", "19:00")).toBeNull();
    expect(minuteOn("2026-10-23", "2026-10-23", "19:00")).toBe(1140);
  });

  it("is null for a time outside any service", () => {
    expect(minuteOn("2026-10-23", "2026-10-23", "10:00")).toBeNull();
  });

  it("is null for an unreadable time", () => {
    expect(minuteOn("2026-10-23", "2026-10-23", "")).toBeNull();
  });
});

describe("blockedTableIds", () => {
  it("lists the tables of a Tonight block that covers the booking start", () => {
    const ids = blockedTableIds([block()], "2026-10-23", 1170);
    expect([...ids].sort()).toEqual(["t1", "t2"]);
  });

  it("ignores a block for another service day", () => {
    expect(blockedTableIds([block({ startsOn: "2026-10-24" })], "2026-10-23", 1170).size).toBe(0);
  });

  it("ignores a block whose window ended before the booking starts", () => {
    const b = block({ window: { version: 1, from: 0, to: 1000 } });
    expect(blockedTableIds([b], "2026-10-23", 1170).size).toBe(0);
  });

  it("does not count a block that begins only after the booking starts", () => {
    const b = block({ window: { version: 1, from: 1200, to: 1300 } });
    expect(blockedTableIds([b], "2026-10-23", 1170).size).toBe(0);
  });

  it("includes the window's first minute and excludes its end", () => {
    const b = block({ window: { version: 1, from: 1170, to: 1300 } });
    expect(blockedTableIds([b], "2026-10-23", 1170).size).toBe(2);
    expect(blockedTableIds([b], "2026-10-23", 1300).size).toBe(0);
  });

  it("ignores blocks that are not table blocks", () => {
    const venueBlock: AvailabilityBlock = {
      id: "v1",
      targetKind: "venue",
      startsOn: "2026-10-23",
      endsOn: "2026-10-23",
      repeatWeekdays: [],
      excludedDates: [],
      source: "tonight",
    };
    expect(blockedTableIds([venueBlock], "2026-10-23", 1170).size).toBe(0);
  });

  it("is empty when the booking is not on the service day", () => {
    expect(blockedTableIds([block()], "2026-10-23", null).size).toBe(0);
  });
});

describe("waitlistClosingRule", () => {
  const closure = (
    over: Partial<Extract<AvailabilityBlock, { targetKind: "channel" }>> = {}
  ): AvailabilityBlock => ({
    id: "c1",
    targetKind: "channel",
    channels: ["waitlist"],
    startsOn: "2026-10-23",
    endsOn: null,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "manual",
    staffNote: "kitchen backed up",
    ...over,
  });

  it("finds a waitlist block in force on the service day", () => {
    expect(waitlistClosingRule([closure()], "2026-10-23")?.id).toBe("c1");
  });

  it("finds an open-ended block that began earlier", () => {
    expect(waitlistClosingRule([closure({ startsOn: "2026-10-01" })], "2026-10-23")?.id).toBe("c1");
  });

  it("skips one that has ended, has not begun, or closes other channels", () => {
    expect(waitlistClosingRule([closure({ endsOn: "2026-10-22" })], "2026-10-23")).toBeNull();
    expect(waitlistClosingRule([closure({ startsOn: "2026-10-24" })], "2026-10-23")).toBeNull();
    expect(waitlistClosingRule([closure({ channels: ["online"] })], "2026-10-23")).toBeNull();
  });

  it("skips a repeating block on a weekday it does not repeat on", () => {
    const mondays = closure({ startsOn: "2026-10-01", repeatWeekdays: [1] });
    expect(waitlistClosingRule([mondays], "2026-10-23")).toBeNull();
    expect(waitlistClosingRule([mondays], "2026-10-26")?.id).toBe("c1");
  });

  it("skips a repeating block on an excluded date", () => {
    const series = closure({
      startsOn: "2026-10-01",
      repeatWeekdays: [5],
      excludedDates: ["2026-10-23"],
    });
    expect(waitlistClosingRule([series], "2026-10-23")).toBeNull();
    expect(waitlistClosingRule([series], "2026-10-30")?.id).toBe("c1");
  });

  it("skips a block that covers only a window of the night", () => {
    const windowed = closure({ window: { version: 1, from: 1200, to: 1300 } });
    expect(waitlistClosingRule([windowed], "2026-10-23")).toBeNull();
  });
});

describe("isTonightOnlyWaitlistClosure", () => {
  const closure = (
    over: Partial<Extract<AvailabilityBlock, { targetKind: "channel" }>> = {}
  ): AvailabilityBlock => ({
    id: "c1",
    targetKind: "channel",
    channels: ["waitlist"],
    startsOn: "2026-10-23",
    endsOn: "2026-10-23",
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "manual",
    ...over,
  });

  it("accepts a waitlist-only block on a single date", () => {
    expect(isTonightOnlyWaitlistClosure(closure())).toBe(true);
  });

  it("rejects other channels, open-ended, ranged and repeating blocks", () => {
    expect(isTonightOnlyWaitlistClosure(closure({ channels: ["waitlist", "online"] }))).toBe(false);
    expect(isTonightOnlyWaitlistClosure(closure({ endsOn: null }))).toBe(false);
    expect(isTonightOnlyWaitlistClosure(closure({ endsOn: "2026-10-24" }))).toBe(false);
    expect(isTonightOnlyWaitlistClosure(closure({ repeatWeekdays: [5] }))).toBe(false);
  });
});
