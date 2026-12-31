import { describe, expect, it } from "vitest";
import type { AvailabilityBlock } from "@mbe/types";
import {
  block,
  rowsOf,
  specialHours,
  THURSDAYS,
  TODAY,
  venue,
  window,
} from "./hub-rows-test-helpers.js";

describe("hubRows: 3 date exceptions and holidays", () => {
  it("lists the next two date exceptions and counts the holidays not planned", () => {
    const config = venue(
      [block("r-nov-26", { startsOn: "2026-11-26", endsOn: "2026-11-26" })],
      [
        specialHours("r-dec-31", "2026-12-31"),
        specialHours("r-dec-24", "2026-12-24"),
        specialHours("r-past", "2026-11-01"),
      ]
    );
    const holidays = [
      { state: { kind: "undecided" } },
      { state: { kind: "closed", ruleId: "r-nov-26" } },
      { state: { kind: "undecided" } },
      { state: { kind: "openAsUsual" } },
      { state: { kind: "undecided" } },
    ] as const;
    expect(rowsOf(config, { holidays })[2]).toEqual({
      row: 3,
      next: [
        {
          ruleId: "r-nov-26",
          kind: "closed",
          nextOn: "2026-11-26",
          startsOn: "2026-11-26",
          endsOn: "2026-11-26",
          weekdays: null,
        },
        {
          ruleId: "r-dec-24",
          kind: "specialHours",
          nextOn: "2026-12-24",
          startsOn: "2026-12-24",
          endsOn: "2026-12-24",
          weekdays: null,
        },
      ],
      holidaysNotPlanned: 3,
    });
  });

  it("lists nothing when there are no date exceptions, and still counts the holidays", () => {
    const holidays = [{ state: { kind: "undecided" } }] as const;
    expect(rowsOf(venue(), { holidays })[2]).toEqual({ row: 3, next: [], holidaysNotPlanned: 1 });
    expect(rowsOf(venue())[2]).toEqual({ row: 3, next: [], holidaysNotPlanned: 0 });
  });

  it("does not list a closure of part of the venue or part of a day as a date exception", () => {
    const onlineBlock: AvailabilityBlock = {
      id: "r-online",
      targetKind: "channel",
      channels: ["online"],
      startsOn: TODAY,
      endsOn: TODAY,
      repeatWeekdays: [],
      excludedDates: [],
      source: "manual",
    };
    const config = venue([block("r-from-six", { window: window(1080) }), onlineBlock]);
    expect(rowsOf(config)[2].next).toEqual([]);
  });

  it("drops a repeating block whose only date left is excluded", () => {
    const series = block("r-series", { ...THURSDAYS, endsOn: TODAY, excludedDates: [TODAY] });
    expect(
      rowsOf(venue([block("r-series", { ...THURSDAYS, endsOn: TODAY })]))[2].next
    ).toMatchObject([{ ruleId: "r-series", nextOn: TODAY }]);
    expect(rowsOf(venue([series]))[2].next).toEqual([]);
  });

  it("steps a repeating block past an excluded date", () => {
    const series = block("r-series", { ...THURSDAYS, excludedDates: [TODAY] });
    expect(rowsOf(venue([series]))[2].next).toMatchObject([
      { ruleId: "r-series", kind: "closed", nextOn: "2026-11-19" },
    ]);
  });
});
