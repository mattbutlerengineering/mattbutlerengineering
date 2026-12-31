import { describe, expect, it } from "vitest";
import type { Reservation } from "@mbe/types";
import { dayTotals, groupForService } from "./reservation-service-groups.js";

function res(id: string, startTime: string, overrides: Partial<Reservation> = {}): Reservation {
  return {
    id,
    date: "2026-06-15",
    startTime,
    endTime: startTime,
    partySize: 2,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: null,
    guestEmail: null,
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "t1",
    venueId: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("groupForService", () => {
  it("orders the book by arrival time, whatever order the list came in", () => {
    const { hours } = groupForService(
      [
        res("late", "2026-06-15T20:00:00Z"),
        res("early", "2026-06-15T18:00:00Z"),
        res("mid", "2026-06-15T18:30:00Z"),
      ],
      "UTC"
    );
    expect(hours.flatMap((h) => h.reservations.map((r) => r.id))).toEqual(["early", "mid", "late"]);
  });

  it("buckets arrivals by the venue's hour and counts each hour's parties and covers", () => {
    const { hours } = groupForService(
      [
        res("a", "2026-06-15T18:00:00Z", { partySize: 4 }),
        res("b", "2026-06-15T18:45:00Z", { partySize: 2 }),
        res("c", "2026-06-15T19:15:00Z", { partySize: 6 }),
      ],
      "UTC"
    );
    expect(hours.map((h) => [h.reservations.length, h.covers])).toEqual([
      [2, 6],
      [1, 6],
    ]);
    expect(hours[0]!.startTime).toBe("2026-06-15T18:00:00Z");
  });

  it("uses the venue's time zone for the hour, not UTC", () => {
    // 18:59Z and 19:01Z are 14:59 and 15:01 in New York (EDT): two hours there too, but
    // 19:01Z and 19:59Z share New York's 15:00 hour.
    const { hours } = groupForService(
      [res("a", "2026-06-15T19:01:00Z"), res("b", "2026-06-15T19:59:00Z")],
      "America/New_York"
    );
    expect(hours).toHaveLength(1);
  });

  it("sets cancelled and no-show parties apart, in time order, and keeps them out of the hours", () => {
    const { hours, inactive } = groupForService(
      [
        res("ns", "2026-06-15T20:00:00Z", { status: "NO_SHOW" }),
        res("ok", "2026-06-15T19:00:00Z"),
        res("cx", "2026-06-15T18:00:00Z", { status: "CANCELLED" }),
        res("done", "2026-06-15T17:00:00Z", { status: "COMPLETED" }),
      ],
      "UTC"
    );
    expect(hours.flatMap((h) => h.reservations.map((r) => r.id))).toEqual(["done", "ok"]);
    expect(inactive.map((r) => r.id)).toEqual(["cx", "ns"]);
  });

  it("returns nothing for an empty book", () => {
    expect(groupForService([], "UTC")).toEqual({ hours: [], inactive: [] });
  });
});

describe("dayTotals", () => {
  it("counts the parties and guests still expected or already dined, never cancelled or no-show", () => {
    expect(
      dayTotals([
        res("a", "2026-06-15T18:00:00Z", { partySize: 4 }),
        res("b", "2026-06-15T18:00:00Z", { partySize: 3, status: "PENDING" }),
        res("c", "2026-06-15T18:00:00Z", { partySize: 2, status: "COMPLETED" }),
        res("d", "2026-06-15T18:00:00Z", { partySize: 6, status: "CANCELLED" }),
        res("e", "2026-06-15T18:00:00Z", { partySize: 5, status: "NO_SHOW" }),
      ])
    ).toEqual({ bookings: 3, covers: 9 });
  });
});
