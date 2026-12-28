import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { deriveTableStatusDelta } from "./events.js";
import type { ReservationEvent } from "../services/events.js";
import type { Reservation } from "@mbe/types";

// ---------------------------------------------------------------------------
// Minimal fixture factory (only fields deriveTableStatusDelta's call into
// deriveTableDisplayStatus reads)
// ---------------------------------------------------------------------------

function makeReservation(overrides?: Partial<Reservation>): Reservation {
  return {
    id: "res-1",
    venueId: "venue-1",
    tableId: "table-1",
    guestId: null,
    guestName: "Alice",
    guestPhone: null,
    guestEmail: null,
    startTime: "2026-06-01T18:00:00.000Z",
    endTime: "2026-06-01T20:00:00.000Z",
    date: "2026-06-01",
    duration: 120,
    partySize: 2,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    confirmationCode: "ABC123",
    source: "online",
    userId: null,
    occasion: null,
    seatingPreference: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...(overrides as any),
  } as Reservation;
}

function makeEvent<T extends ReservationEvent["type"]>(
  type: T,
  data: Reservation,
  venueId = "venue-1"
): ReservationEvent {
  return {
    type,
    venueId,
    timestamp: "2026-06-01T18:00:00.000Z",
    data,
  } as ReservationEvent;
}

describe("deriveTableStatusDelta", () => {
  // deriveTableStatusDelta reads the wall clock internally, so pin it to a
  // fixed instant; each fixture places its [startTime, endTime) window around it.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T18:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("derives a seated delta for a 'reservation:created' event underway now", () => {
    const reservation = makeReservation({
      tableId: "table-7",
      status: "CONFIRMED",
      startTime: "2026-06-01T17:30:00.000Z",
      endTime: "2026-06-01T19:00:00.000Z",
    });
    const event = makeEvent("reservation:created", reservation);

    const deltas = deriveTableStatusDelta(event);

    expect(deltas).toEqual([{ tableId: "table-7", status: "seated" }]);
  });

  it("derives an available delta for a 'reservation:cancelled' event", () => {
    const reservation = makeReservation({
      tableId: "table-7",
      status: "CANCELLED",
      startTime: "2026-06-01T17:30:00.000Z",
      endTime: "2026-06-01T19:00:00.000Z",
    });
    const event = makeEvent("reservation:cancelled", reservation);

    const deltas = deriveTableStatusDelta(event);

    expect(deltas).toEqual([{ tableId: "table-7", status: "available" }]);
  });

  it("covers every table of a joined booking (#14362)", () => {
    const reservation = makeReservation({
      tableId: "table-7",
      combinedTableIds: ["table-7", "table-8"],
      status: "CANCELLED",
    });

    expect(deriveTableStatusDelta(makeEvent("reservation:cancelled", reservation))).toEqual([
      { tableId: "table-7", status: "available" },
      { tableId: "table-8", status: "available" },
    ]);
  });

  it("derives a seated delta for a 'hold:confirmed' event", () => {
    const reservation = makeReservation({ tableId: "table-9", status: "CONFIRMED" });
    const event = makeEvent("hold:confirmed", reservation);

    const deltas = deriveTableStatusDelta(event);

    expect(deltas).toEqual([{ tableId: "table-9", status: "seated" }]);
  });

  it("derives a seated delta for a 'reservation:updated' event underway now", () => {
    const reservation = makeReservation({
      tableId: "table-4",
      status: "CONFIRMED",
      startTime: "2026-06-01T17:30:00.000Z",
      endTime: "2026-06-01T19:00:00.000Z",
    });
    const event = makeEvent("reservation:updated", reservation);

    const deltas = deriveTableStatusDelta(event);

    expect(deltas).toEqual([{ tableId: "table-4", status: "seated" }]);
  });

  it("derives a needs-bussing delta for a COMPLETED reservation before its end time", () => {
    const reservation = makeReservation({
      tableId: "table-3",
      status: "COMPLETED",
      startTime: "2026-06-01T17:30:00.000Z",
      endTime: "2026-06-01T19:00:00.000Z",
    });
    const event = makeEvent("reservation:updated", reservation);

    const deltas = deriveTableStatusDelta(event);

    expect(deltas).toEqual([{ tableId: "table-3", status: "needs-bussing" }]);
  });

  it("derives a needs-bussing delta once the reservation's end time is reached", () => {
    const reservation = makeReservation({
      tableId: "table-5",
      status: "CONFIRMED",
      startTime: "2026-06-01T16:00:00.000Z",
      endTime: "2026-06-01T18:00:00.000Z",
    });
    const event = makeEvent("reservation:updated", reservation);

    const deltas = deriveTableStatusDelta(event);

    expect(deltas).toEqual([{ tableId: "table-5", status: "needs-bussing" }]);
  });

  it("derives a reserved-soon delta for a reservation starting in 30 minutes", () => {
    const reservation = makeReservation({
      tableId: "table-6",
      status: "CONFIRMED",
      startTime: "2026-06-01T18:30:00.000Z",
      endTime: "2026-06-01T20:00:00.000Z",
    });
    const event = makeEvent("reservation:created", reservation);

    const deltas = deriveTableStatusDelta(event);

    expect(deltas).toEqual([{ tableId: "table-6", status: "reserved-soon" }]);
  });

  it("returns no deltas for an event type outside the reservation-transition set", () => {
    const reservation = makeReservation();
    const event = makeEvent("table:updated" as ReservationEvent["type"], reservation as never);

    const deltas = deriveTableStatusDelta(event);

    expect(deltas).toEqual([]);
  });
});
