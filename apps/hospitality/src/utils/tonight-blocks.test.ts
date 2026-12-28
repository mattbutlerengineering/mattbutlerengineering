import { describe, expect, it } from "vitest";
import type { AvailabilityBlock } from "@mbe/types";
import { DINNER_CONFIG, DINNER_TZ } from "./dinner-config.fixture.js";
import {
  closedTableIdsAt,
  isTonightOnlyWaitlistClosure,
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

describe("closedTableIdsAt (#14413, #14415)", () => {
  const tables = [
    { id: "t1", sectionId: null },
    { id: "t2", sectionId: null },
    { id: "p1", sectionId: "patio" },
  ];
  const closed = (blocks: AvailabilityBlock[], minute = 1170, date = "2026-10-23") =>
    [
      ...closedTableIdsAt(
        { ...DINNER_CONFIG, availabilityBlocks: blocks },
        DINNER_TZ,
        tables,
        date,
        minute
      ),
    ].sort();
  const patio = {
    ...block(),
    targetKind: "section",
    sectionId: "patio",
    tableIds: undefined,
  } as unknown as AvailabilityBlock;

  it("lists tables closed on any day of a range, whoever closed them", () => {
    const range = block({ startsOn: "2026-10-20", endsOn: "2026-10-30", source: "manual" });
    expect(closed([range])).toEqual(["t1", "t2"]);
    expect(closed([range], 1170, "2026-10-31")).toEqual([]);
  });

  it("lists every table of a closed section", () => {
    expect(closed([patio])).toEqual(["p1"]);
  });

  it("includes the window's first minute and excludes its end", () => {
    const b = block({ window: { version: 1, from: 1170, to: 1300 } });
    expect(closed([b], 1169)).toEqual([]);
    expect(closed([b], 1170)).toEqual(["t1", "t2"]);
    expect(closed([b], 1300)).toEqual([]);
  });

  it("ignores blocks that are not about tables", () => {
    const online = {
      ...block(),
      targetKind: "channel",
      channels: ["online"],
      tableIds: undefined,
    } as unknown as AvailabilityBlock;
    expect(closed([online])).toEqual([]);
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
