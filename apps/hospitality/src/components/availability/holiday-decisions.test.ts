import { describe, expect, it } from "vitest";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  DateException,
  HolidayDecision,
} from "@mbe/types";
import { holidayStates, HOLIDAY_HORIZON_DAYS } from "./holiday-decisions.js";

const EMPTY: AvailabilityConfigV2 = {
  venueServices: [],
  weeklySchedules: [],
  weeklyScheduleServices: [],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const closedEx = (startsOn: string, endsOn = startsOn): DateException => ({
  id: `ex-closed-${startsOn}`,
  kind: "closed",
  startsOn,
  endsOn,
  source: "manual",
});

const hoursEx = (startsOn: string, endsOn = startsOn): DateException => ({
  id: `ex-hours-${startsOn}`,
  kind: "different_hours",
  startsOn,
  endsOn,
  source: "manual",
  services: { version: 1, services: [] },
});

const block = (
  startsOn: string,
  extra: Partial<Extract<AvailabilityBlock, { targetKind: "venue" }>> = {}
): AvailabilityBlock => ({
  id: `blk-${startsOn}`,
  targetKind: "venue",
  startsOn,
  endsOn: startsOn,
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
  ...extra,
});

const decision = (serviceDate: string): HolidayDecision => ({
  serviceDate,
  decision: "open_as_usual",
  createdAt: "2026-11-08T12:00:00.000Z",
});

const stateOf = (
  exceptions: readonly DateException[],
  blocks: readonly AvailabilityBlock[],
  decisions: readonly HolidayDecision[],
  date: string,
  today = "2026-11-08"
) =>
  holidayStates(
    "US",
    today,
    { dateExceptions: [...exceptions], availabilityBlocks: [...blocks] },
    decisions
  ).find((h) => h.date === date)?.state;

describe("holidayStates horizon", () => {
  it("lists every holiday from today (inclusive) to 365 days, across the year boundary", () => {
    const states = holidayStates("US", "2026-11-08", EMPTY, []);
    expect(HOLIDAY_HORIZON_DAYS).toBe(365);
    expect(states[0]).toMatchObject({ id: "thanksgiving", date: "2026-11-26" });
    expect(states.some((h) => h.date === "2027-01-01")).toBe(true);
    expect(states.some((h) => h.id === "thanksgiving" && h.date === "2027-11-25")).toBe(false);
    expect(states.some((h) => h.id === "independenceDay" && h.date === "2027-07-04")).toBe(true);
    const dates = states.map((h) => h.date);
    expect(dates).toEqual([...dates].sort());
    expect(states.every((h) => h.state.kind === "undecided")).toBe(true);
  });

  it("includes a holiday that is today and one on the last day of the horizon", () => {
    expect(holidayStates("US", "2026-11-26", EMPTY, [])[0]?.id).toBe("thanksgiving");
    const last = holidayStates("US", "2026-11-26", EMPTY, []).at(-1);
    expect(last).toMatchObject({ id: "thanksgiving", date: "2027-11-25" });
  });
});

describe("holidayStates precedence", () => {
  it("is undecided with no rule and no decision", () => {
    expect(stateOf([], [], [], "2026-11-26")).toEqual({ kind: "undecided" });
  });

  it("reads a decision as open as usual", () => {
    expect(stateOf([], [], [decision("2026-11-26")], "2026-11-26")).toEqual({
      kind: "openAsUsual",
    });
  });

  it("reads a one-date closed exception or whole-venue block as closed", () => {
    const ex = closedEx("2026-11-26");
    expect(stateOf([ex], [], [], "2026-11-26")).toEqual({ kind: "closed", ruleId: ex.id });
    const b = block("2026-11-26");
    expect(stateOf([], [b], [], "2026-11-26")).toEqual({ kind: "closed", ruleId: b.id });
  });

  it("reads a one-date different_hours exception as special hours", () => {
    const ex = hoursEx("2026-11-26");
    expect(stateOf([ex], [], [], "2026-11-26")).toEqual({ kind: "specialHours", ruleId: ex.id });
  });

  it("lets a closure outrank an open mark and special hours", () => {
    const closed = closedEx("2026-11-26");
    expect(
      stateOf([hoursEx("2026-11-26"), closed], [], [decision("2026-11-26")], "2026-11-26")
    ).toEqual({ kind: "closed", ruleId: closed.id });
  });

  it("reads ranges, open-ended blocks, repeating blocks, and channel/service blocks as other", () => {
    expect(stateOf([closedEx("2026-12-24", "2026-12-26")], [], [], "2026-12-24")).toEqual({
      kind: "other",
    });
    expect(stateOf([], [block("2026-12-01", { endsOn: null })], [], "2026-12-24")).toEqual({
      kind: "other",
    });
    const thursdays = block("2026-12-01", { endsOn: null, repeatWeekdays: [4] });
    expect(stateOf([], [thursdays], [], "2026-12-24")).toEqual({ kind: "other" });
    expect(stateOf([], [thursdays], [], "2026-12-25")).toEqual({ kind: "undecided" });
    const channel: AvailabilityBlock = {
      id: "blk-ch",
      targetKind: "channel",
      channels: ["online"],
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      repeatWeekdays: [],
      excludedDates: [],
      source: "manual",
    };
    expect(stateOf([], [channel], [decision("2026-12-24")], "2026-12-24")).toEqual({
      kind: "other",
    });
  });

  it("ignores excluded dates on repeating blocks", () => {
    const thursdays = block("2026-12-01", {
      endsOn: null,
      repeatWeekdays: [4],
      excludedDates: ["2026-12-24"],
    });
    expect(stateOf([], [thursdays], [], "2026-12-24")).toEqual({ kind: "undecided" });
    expect(stateOf([], [thursdays], [], "2026-12-31")).toEqual({ kind: "other" });
  });

  it("ignores tonight blocks and exceptions", () => {
    const tonightBlk = block("2026-11-26", { source: "tonight" });
    expect(stateOf([], [tonightBlk], [], "2026-11-26")).toEqual({ kind: "undecided" });
  });
});
