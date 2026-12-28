import { describe, expect, it } from "vitest";
import type { AvailabilityBlock } from "@mbe/types";
import { closuresLines } from "./hub-closures-text.js";
import { block, rowsOf, TEXT, THURSDAYS, TODAY, venue, window } from "./hub-rows-test-helpers.js";

const YESTERDAY = "2026-11-11";
const TOMORROW = "2026-11-13";
const EMPTY = { row: 4, pause: null, tonight: [], now: [], next: null };

const channelBlock = (
  id: string,
  channels: readonly ("online" | "phone" | "waitlist")[],
  rest: Record<string, unknown> = {}
): AvailabilityBlock =>
  ({
    id,
    targetKind: "channel",
    channels: [...channels],
    startsOn: TODAY,
    endsOn: TODAY,
    repeatWeekdays: [],
    excludedDates: [],
    source: "manual",
    ...rest,
  }) as AvailabilityBlock;

const FROM_CLOSURE = { source: "closure", untilMinute: null };
const PATIO: AvailabilityBlock = {
  id: "r-patio",
  targetKind: "section",
  sectionId: "sec-patio",
  startsOn: "2026-11-01",
  endsOn: null,
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
};

describe("hubRows: 4 closures and pauses", () => {
  it("lists what is closed now, then the next closure", () => {
    const thanksgiving = block("r-nov-26", { startsOn: "2026-11-26", endsOn: "2026-11-26" });
    const later = block("r-dec-25", { startsOn: "2026-12-25", endsOn: "2026-12-25" });
    expect(rowsOf(venue([later, thanksgiving, PATIO]))[3]).toEqual({
      ...EMPTY,
      now: [
        {
          ruleId: "r-patio",
          target: { kind: "section", sectionId: "sec-patio", name: "Patio" },
          nextOn: TODAY,
          startsOn: "2026-11-01",
          endsOn: null,
          weekdays: null,
          window: null,
        },
      ],
      next: {
        ruleId: "r-nov-26",
        target: { kind: "venue" },
        nextOn: "2026-11-26",
        startsOn: "2026-11-26",
        endsOn: "2026-11-26",
        weekdays: null,
        window: null,
      },
    });
  });

  it("lists nothing when nothing is closed or paused", () => {
    expect(rowsOf(venue())[3]).toEqual(EMPTY);
  });

  it("holds a closure whose time has not come as the next closure, not as closed now", () => {
    const fromSix = block("r-from-six", { window: window(1080) });
    const expected = { ruleId: "r-from-six", nextOn: TODAY, window: { from: 1080, to: 2880 } };
    expect(rowsOf(venue([fromSix]))[3]).toMatchObject({ now: [], next: expected });
    expect(rowsOf(venue([fromSix]), { nowMinute: 1100 })[3]).toMatchObject({
      now: [expected],
      next: null,
    });
  });

  it("reads a repeating closure by its weekdays, and only on the days it covers", () => {
    const series = block("r-series", THURSDAYS);
    expect(rowsOf(venue([series]))[3].now).toMatchObject([{ ruleId: "r-series", weekdays: [4] }]);
    expect(rowsOf(venue([series]), { today: TOMORROW })[3]).toMatchObject({
      now: [],
      next: { ruleId: "r-series", nextOn: "2026-11-19" },
    });
  });
});

describe("hubRows: 4, a series date excluded from a repeating block", () => {
  it("steps past an excluded date to find the next closure", () => {
    const series = block("r-series", { ...THURSDAYS, excludedDates: [TODAY] });
    const tomorrow = block("r-tomorrow", { startsOn: TOMORROW, endsOn: TOMORROW });
    expect(rowsOf(venue([series, tomorrow]))[3]).toMatchObject({
      now: [],
      next: { ruleId: "r-tomorrow", nextOn: TOMORROW },
    });
    expect(rowsOf(venue([series]))[3].next).toMatchObject({
      ruleId: "r-series",
      nextOn: "2026-11-19",
    });
  });

  it("drops a series whose only date left is excluded", () => {
    const ending = block("r-series", { ...THURSDAYS, endsOn: TODAY, excludedDates: [TODAY] });
    expect(rowsOf(venue([ending]))[3]).toEqual(EMPTY);
  });
});

describe("hubRows: 4, a closure for part of each day", () => {
  it("sorts a closure whose time has passed today by the next day it closes", () => {
    const mornings = block("r-mornings", { endsOn: "2026-11-14", window: window(660, 720) });
    const tomorrow = block("r-tomorrow", { startsOn: TOMORROW, endsOn: TOMORROW });
    const afternoon = { nowMinute: 780 };
    expect(rowsOf(venue([mornings]), afternoon)[3]).toMatchObject({
      now: [],
      next: { ruleId: "r-mornings", nextOn: TOMORROW },
    });
    expect(
      rowsOf({ ...venue([mornings]), availabilityBlocks: [mornings, tomorrow] }, afternoon)[3].next
    ).toMatchObject({
      ruleId: "r-tomorrow",
    });
  });

  it("drops a one-day closure whose time has passed", () => {
    const morning = block("r-morning", { window: window(660, 720) });
    expect(rowsOf(venue([morning]), { nowMinute: 780 })[3]).toEqual(EMPTY);
  });

  it("is in force after midnight while yesterday's service still runs", () => {
    const lateNight = block("r-late", {
      startsOn: YESTERDAY,
      endsOn: YESTERDAY,
      window: window(1320, 1560),
    });
    const config = venue([lateNight], [], { regularClosesAt: 1560 });
    expect(rowsOf(config, { nowMinute: 30 })[3]).toMatchObject({
      now: [{ ruleId: "r-late", nextOn: YESTERDAY, window: { from: 1320, to: 1560 } }],
      next: null,
    });
    expect(rowsOf(config)[3]).toEqual(EMPTY);
  });
});

describe("hubRows: 4, what a closure closes", () => {
  const targetOf = (closure: AvailabilityBlock, sectionNames?: ReadonlyMap<string, string>) =>
    rowsOf(venue([closure]), sectionNames ? { sectionNames } : {})[3].now[0]?.target;

  it("keeps a closure of one service apart from the venue", () => {
    const dinner: AvailabilityBlock = {
      id: "r-dinner",
      targetKind: "service",
      venueServiceId: "vs-dinner",
      startsOn: TODAY,
      endsOn: TODAY,
      repeatWeekdays: [],
      excludedDates: [],
      source: "manual",
    };
    expect(targetOf(dinner)).toEqual({
      kind: "service",
      venueServiceId: "vs-dinner",
      name: "Dinner",
    });
  });

  it("counts the tables of a table block", () => {
    const tables: AvailabilityBlock = {
      id: "r-tables",
      targetKind: "table",
      tableIds: ["t-1", "t-2", "t-3"],
      startsOn: TODAY,
      endsOn: TODAY,
      repeatWeekdays: [],
      excludedDates: [],
      source: "manual",
    };
    expect(targetOf(tables)).toEqual({ kind: "tables", count: 3 });
  });

  it("keeps a section whose name is not known as a section, with no name", () => {
    const unnamed = { kind: "section", sectionId: "sec-patio", name: null };
    expect(targetOf(PATIO, new Map([["sec-bar", "Bar"]]))).toEqual(unnamed);
    expect(targetOf(PATIO, new Map())).toEqual(unnamed);
  });

  it("carries the ways of booking a channel block stops", () => {
    const phones = channelBlock("r-phones", ["online", "phone"]);
    expect(rowsOf(venue([phones]))[3]).toMatchObject({
      pause: null,
      now: [{ ruleId: "r-phones", target: { kind: "booking", channels: ["online", "phone"] } }],
    });
  });
});

describe("hubRows: 4, online pause", () => {
  it("carries an open-ended pause that is in force, apart from the closures", () => {
    expect(rowsOf(venue([channelBlock("r-pause", ["online"], { endsOn: null })]))[3]).toEqual({
      ...EMPTY,
      pause: { ...FROM_CLOSURE, ruleId: "r-pause", inForce: true, fromMinute: null, endsOn: null },
    });
  });

  it("carries an open-ended pause that is waiting for its time", () => {
    const waiting = channelBlock("r-pause", ["online"], { endsOn: null, window: window(1080) });
    expect(rowsOf(venue([waiting]))[3]).toEqual({
      ...EMPTY,
      pause: { ...FROM_CLOSURE, ruleId: "r-pause", inForce: false, fromMinute: 1080, endsOn: null },
    });
    expect(rowsOf(venue([waiting]), { nowMinute: 1100 })[3].pause).toMatchObject({
      inForce: true,
    });
  });

  it("carries a pause for tonight only, in force, with the date it ends", () => {
    expect(rowsOf(venue([channelBlock("r-pause", ["online"])]))[3]).toEqual({
      ...EMPTY,
      pause: { ...FROM_CLOSURE, ruleId: "r-pause", inForce: true, fromMinute: null, endsOn: TODAY },
    });
  });

  it("names the pause in force of two, and leaves the other with the closures", () => {
    const tonight = channelBlock("r-tonight-only", ["online"], { window: window(1080) });
    const open = channelBlock("r-open", ["online"], { startsOn: "2026-11-01", endsOn: null });
    expect(rowsOf({ ...venue(), availabilityBlocks: [tonight, open] })[3]).toMatchObject({
      pause: { ruleId: "r-open", inForce: true, endsOn: null },
      now: [],
      next: { ruleId: "r-tonight-only", target: { kind: "booking", channels: ["online"] } },
    });
  });

  it("still reads last night's pause after midnight while that night runs (#14394)", () => {
    const lastNight = channelBlock("r-last", ["online"], {
      startsOn: YESTERDAY,
      endsOn: YESTERDAY,
      source: "pause",
    });
    const config = venue([lastNight], [], { regularClosesAt: 1560 });
    expect(rowsOf(config, { nowMinute: 30 })[3]).toMatchObject({
      pause: { ruleId: "r-last", source: "closure", inForce: true, endsOn: TODAY },
    });
    expect(rowsOf(config, { nowMinute: 180 })[3]).toMatchObject({ pause: null });
  });

  it("does not read a pause that starts on a later date as the pause", () => {
    const later = channelBlock("r-later", ["online"], {
      startsOn: "2026-11-20",
      endsOn: "2026-11-20",
    });
    expect(rowsOf(venue([later]))[3]).toMatchObject({ pause: null, next: { ruleId: "r-later" } });
  });
});

describe("hubRows: 4, an online stop made for tonight is the pause", () => {
  const stop = (id: string, from: number, to = 2880, rest: Record<string, unknown> = {}) =>
    channelBlock(id, ["online"], {
      source: "tonight",
      window: window(from, to),
      ...rest,
    });

  it("carries a stop for the rest of tonight as the pause in force", () => {
    expect(rowsOf(venue([stop("r-stop", 0)]))[3]).toEqual({
      ...EMPTY,
      pause: {
        ruleId: "r-stop",
        source: "tonight",
        inForce: true,
        fromMinute: 0,
        untilMinute: null,
        endsOn: TODAY,
      },
    });
  });

  it("carries a stop that waits for its time, then one in force with the minute it ends", () => {
    const evening = venue([stop("r-stop", 1080, 1200)]);
    expect(rowsOf(evening)[3].pause).toEqual({
      ruleId: "r-stop",
      source: "tonight",
      inForce: false,
      fromMinute: 1080,
      untilMinute: 1200,
      endsOn: TODAY,
    });
    expect(rowsOf(evening, { nowMinute: 1100 })[3].pause).toMatchObject({ inForce: true });
    expect(rowsOf(evening, { nowMinute: 1200 })[3]).toEqual(EMPTY);
  });

  it("keeps last night's tonight stop until that service ends", () => {
    const pausedLastNight = stop("r-stop", 0, 2880, { startsOn: YESTERDAY, endsOn: YESTERDAY });
    const config = venue([pausedLastNight], [], { regularClosesAt: 1560 });
    const atHalfPast = rowsOf(config, { nowMinute: 30 })[3];
    expect(atHalfPast.pause).toMatchObject({ ruleId: "r-stop", source: "tonight", inForce: true });
    expect(closuresLines(atHalfPast, TODAY, TEXT)).toEqual([
      { ruleId: "r-stop", text: "Online booking paused until tonight ends" },
    ]);
    expect(rowsOf(config, { nowMinute: 120 })[3]).toEqual(EMPTY);
  });
});

describe("hubRows: 4, changes made for tonight", () => {
  it("lists a close-early for tonight", () => {
    const closeAtEight = block("r-close", {
      source: "tonight",
      window: window(1200, 2880),
    });
    expect(rowsOf(venue([closeAtEight]))[3]).toEqual({
      ...EMPTY,
      tonight: [{ ruleId: "r-close", closeAt: 1200, window: null }],
    });
  });

  it("lists a stop of the whole venue for part of tonight", () => {
    const stop = block("r-stop", {
      source: "tonight",
      window: window(1170, 1200),
    });
    expect(rowsOf(venue([stop]))[3].tonight).toEqual([
      { ruleId: "r-stop", closeAt: null, window: { from: 1170, to: 1200 } },
    ]);
  });

  it("does not list a change made for another night", () => {
    const yesterday = block("r-close", {
      source: "tonight",
      startsOn: YESTERDAY,
      endsOn: YESTERDAY,
      window: window(1200, 2880),
    });
    expect(rowsOf(venue([yesterday]))[3].tonight).toEqual([]);
  });
});
