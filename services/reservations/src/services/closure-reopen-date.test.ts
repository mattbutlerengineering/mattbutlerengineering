import { describe, expect, it, vi } from "vitest";
import type { AvailabilityBlock, DateException } from "@mbe/types";
import { carryByDate, rangeAroundBlock, rangeAroundException } from "./closure-reopen-date.js";

const exc = (startsOn: string, endsOn: string | undefined, extra: Partial<DateException> = {}) =>
  ({
    id: "r1",
    kind: "closed",
    source: "manual",
    startsOn,
    ...(endsOn ? { endsOn } : {}),
    guestMessage: "Closed",
    ...extra,
  }) as DateException;

const blk = (
  startsOn: string,
  endsOn: string | undefined,
  extra: Partial<AvailabilityBlock> = {}
) =>
  ({
    id: "b1",
    targetKind: "venue",
    startsOn,
    ...(endsOn ? { endsOn } : {}),
    repeatWeekdays: [],
    excludedDates: [],
    source: "manual",
    guestMessage: "Closed",
    ...extra,
  }) as AvailabilityBlock;

const ids = () => {
  let n = 0;
  return () => `new-${++n}`;
};

describe("rangeAroundException", () => {
  it("splits a middle date into the dates before and after it, under new ids", () => {
    const parts = rangeAroundException(exc("2026-12-24", "2026-12-28"), "2026-12-26", ids());
    expect(parts).toEqual({
      kind: "parts",
      parts: [
        expect.objectContaining({ id: "new-1", startsOn: "2026-12-24", endsOn: "2026-12-25" }),
        expect.objectContaining({ id: "new-2", startsOn: "2026-12-27", endsOn: "2026-12-28" }),
      ],
    });
  });

  it("keeps the message and everything else the exception carried", () => {
    const result = rangeAroundException(exc("2026-12-24", "2026-12-28"), "2026-12-26", ids());
    expect(result.kind === "parts" && result.parts.map((p) => p.guestMessage)).toEqual([
      "Closed",
      "Closed",
    ]);
  });

  it("trims an edge date: one part only", () => {
    expect(rangeAroundException(exc("2026-12-24", "2026-12-28"), "2026-12-24", ids())).toEqual({
      kind: "parts",
      parts: [expect.objectContaining({ startsOn: "2026-12-25", endsOn: "2026-12-28" })],
    });
    expect(rangeAroundException(exc("2026-12-24", "2026-12-28"), "2026-12-28", ids())).toEqual({
      kind: "parts",
      parts: [expect.objectContaining({ startsOn: "2026-12-24", endsOn: "2026-12-27" })],
    });
  });

  it("leaves no part for a one-date exception", () => {
    expect(rangeAroundException(exc("2026-12-24", "2026-12-24"), "2026-12-24", ids())).toEqual({
      kind: "parts",
      parts: [],
    });
  });

  it.each([
    ["a date outside the range", exc("2026-12-24", "2026-12-28"), "2026-12-30"],
    ["an open end", exc("2026-12-24", undefined), "2026-12-25"],
  ])("refuses %s", (_name, row, date) => {
    expect(rangeAroundException(row, date, ids()).kind).toBe("invalid");
  });
});

describe("rangeAroundBlock", () => {
  it("splits a middle date and partitions excludedDates", () => {
    const result = rangeAroundBlock(
      blk("2026-12-24", "2026-12-28", { excludedDates: ["2026-12-24", "2026-12-28"] }),
      "2026-12-26",
      ids()
    );
    expect(result).toEqual({
      kind: "parts",
      parts: [
        expect.objectContaining({
          id: "new-1",
          startsOn: "2026-12-24",
          endsOn: "2026-12-25",
          excludedDates: ["2026-12-24"],
        }),
        expect.objectContaining({
          id: "new-2",
          startsOn: "2026-12-27",
          endsOn: "2026-12-28",
          excludedDates: ["2026-12-28"],
        }),
      ],
    });
  });

  it.each([
    ["a date outside the range", blk("2026-12-24", "2026-12-28"), "2026-12-30"],
    ["an open end", blk("2026-12-24", undefined), "2026-12-25"],
    ["a repeating block", blk("2026-12-24", "2027-02-28", { repeatWeekdays: [1] }), "2026-12-28"],
  ])("refuses %s", (_name, row, date) => {
    expect(rangeAroundBlock(row, date, ids()).kind).toBe("invalid");
  });
});

describe("a date that is not on the calendar", () => {
  it.each(["2027-02-31", "2027-02-29", "2027-04-31", "2026-11-31"])(
    "refuses %s, which a regex accepts and Date rolls into the next month",
    (date) => {
      expect(rangeAroundException(exc("2027-02-25", "2027-03-10"), date, ids()).kind).toBe(
        "invalid"
      );
      expect(rangeAroundBlock(blk("2027-02-25", "2027-03-10"), date, ids()).kind).toBe("invalid");
    }
  );

  it("accepts a real leap day", () => {
    expect(rangeAroundException(exc("2028-02-27", "2028-03-02"), "2028-02-29", ids()).kind).toBe(
      "parts"
    );
    expect(rangeAroundBlock(blk("2028-02-27", "2028-03-02"), "2028-02-29", ids()).kind).toBe(
      "parts"
    );
  });
});

describe("carryByDate", () => {
  it("moves each part's outcomes by service date and returns every id moved once", async () => {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([{ id: "o1" }])
      .mockResolvedValueOnce([{ id: "o2" }, { id: "o3" }]);
    const executeRaw = vi.fn().mockResolvedValue(1);
    const parts = [
      exc("2026-12-24", "2026-12-25", { id: "a" }),
      exc("2026-12-27", "2026-12-28", { id: "b" }),
    ];
    const carried = await carryByDate(
      { closureOutcome: { findMany }, $executeRaw: executeRaw } as never,
      "v1",
      "r1",
      parts,
      [],
      { fromKind: "exception" }
    );
    expect(carried).toEqual({ from: "r1", fromKind: "exception", outcomeIds: ["o1", "o2", "o3"] });
    expect(findMany.mock.calls[0]![0].where).toMatchObject({
      venueId: "v1",
      OR: [{ dateExceptionId: "r1" }, { availabilityBlockId: "r1" }],
      reservation: {
        date: { gte: new Date("2026-12-24T00:00:00Z"), lte: new Date("2026-12-25T00:00:00Z") },
      },
    });
    expect(executeRaw).toHaveBeenCalledTimes(2);
  });

  it("returns null when no outcome is on a part's dates", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const carried = await carryByDate(
      { closureOutcome: { findMany }, $executeRaw: vi.fn() } as never,
      "v1",
      "r1",
      [exc("2026-12-24", "2026-12-25", { id: "a" })],
      [],
      { fromKind: "exception" }
    );
    expect(carried).toBeNull();
  });
});
