import { describe, it, expect, vi } from "vitest";
import { reservationChanges, type WindowOf } from "./gen-reservation-changes.js";

const UNREADABLE = "That time can't be read.";

const BOOKING = {
  startTime: "2026-12-06T07:30:00.000Z",
  endTime: "2026-12-06T09:00:00.000Z",
  partySize: 4,
  tableId: "t1",
  notes: null,
};

describe("reservationChanges", () => {
  it("refuses when nothing differs from the booking", () => {
    const windowOf: WindowOf = vi.fn();

    const result = reservationChanges(BOOKING, {}, "UTC", windowOf, UNREADABLE);

    expect(result).toEqual({
      error: "Nothing differs from the booking, so nothing was changed.",
    });
    expect(windowOf).not.toHaveBeenCalled();
  });

  it("refuses when every given field already matches the booking", () => {
    const windowOf: WindowOf = vi.fn();

    const result = reservationChanges(
      BOOKING,
      { partySize: 4, tableId: "t1" },
      "UTC",
      windowOf,
      UNREADABLE
    );

    expect(result).toEqual({
      error: "Nothing differs from the booking, so nothing was changed.",
    });
  });

  it("sends only the fields that changed, with no time recompute needed", () => {
    const windowOf: WindowOf = vi.fn();

    const result = reservationChanges(
      BOOKING,
      { partySize: 6, notes: "Window seat" },
      "UTC",
      windowOf,
      UNREADABLE
    );

    expect(result).toEqual({ update: { partySize: 6, notes: "Window seat" } });
    expect(windowOf).not.toHaveBeenCalled();
  });

  it("recomputes the instant window when a date or time changes", () => {
    const windowOf: WindowOf = vi
      .fn()
      .mockReturnValue({ start: "2026-12-07T04:00:00.000Z", end: "2026-12-07T05:30:00.000Z" });

    const result = reservationChanges(
      BOOKING,
      { startTime: "20:00", endTime: "21:30", partySize: 6 },
      "UTC",
      windowOf,
      UNREADABLE
    );

    expect(windowOf).toHaveBeenCalledWith("2026-12-06", "20:00", "21:30", "UTC");
    expect(result).toEqual({
      update: {
        partySize: 6,
        startTime: "2026-12-07T04:00:00.000Z",
        endTime: "2026-12-07T05:30:00.000Z",
      },
    });
  });

  it("refuses with the given message when the recomputed window can't be read", () => {
    const windowOf: WindowOf = vi.fn().mockReturnValue(undefined);

    const result = reservationChanges(
      BOOKING,
      { startTime: "whenever" },
      "UTC",
      windowOf,
      UNREADABLE
    );

    expect(result).toEqual({ error: UNREADABLE });
  });
});
