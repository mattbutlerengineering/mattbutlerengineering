import { describe, expect, it } from "vitest";
import type { Reservation } from "@mbe/types";
import { recentVisits } from "./recent-visits.js";

const table = (
  id: string,
  startTime: string,
  partySize: number,
  status: Reservation["status"] = "COMPLETED",
  source: Reservation["source"] = "event_proposal"
) => ({ id, startTime, partySize, status, source }) as Reservation;

const lines = (reservations: Reservation[]) =>
  recentVisits(reservations).map((r) => [r.id, r.partySize, r.status]);

const EVENT = "2026-12-20T19:00:00Z";

describe("recentVisits", () => {
  it("lists an event over several tables once, with the whole party (#15423)", () => {
    expect(
      lines([
        table("a", EVENT, 8),
        table("b", EVENT, 6),
        table("c", EVENT, 4),
        table("d", "2026-11-02T19:00:00Z", 10),
      ])
    ).toEqual([
      ["a", 18, "COMPLETED"],
      ["d", 10, "COMPLETED"],
    ]);
  });

  it("reads an event with unused tables as the whole party that came", () => {
    expect(
      lines([
        table("a", EVENT, 8, "CANCELLED"),
        table("b", EVENT, 6, "NO_SHOW"),
        table("c", EVENT, 4),
      ])
    ).toEqual([["c", 18, "COMPLETED"]]);
  });

  it("reads an event nobody came to as a no-show, not a cancellation", () => {
    expect(lines([table("a", EVENT, 8, "CANCELLED"), table("b", EVENT, 6, "NO_SHOW")])).toEqual([
      ["b", 14, "NO_SHOW"],
    ]);
  });

  it("leaves out tables held for a payment that never went through", () => {
    const held = (id: string, cancellationReason: string) => ({
      ...table(id, EVENT, 9, "CANCELLED"),
      cancellationReason,
    });
    const released = [
      held("x", "event_deposit_failed"),
      held("y", "event_hold_expired"),
      held("z", "event_declined"),
      held("w", "event_proposal_revised"),
    ];
    const booked = [held("a", "guest_request"), held("b", "guest_request")];

    expect(lines([...released, ...booked])).toEqual([["a", 18, "CANCELLED"]]);
    expect(lines(released)).toEqual([]);
  });

  it("keeps ordinary bookings at one time apart, and lists five at most", () => {
    const direct = [1, 2, 3, 4, 5, 6].map((n) => table(`d${n}`, EVENT, 2, "COMPLETED", "direct"));
    expect(recentVisits(direct).map((r) => r.id)).toEqual(["d1", "d2", "d3", "d4", "d5"]);
  });
});
