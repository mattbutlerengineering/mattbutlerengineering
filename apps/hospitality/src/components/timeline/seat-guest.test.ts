import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Reservation, Table } from "@mbe/types";
import {
  findReservationTable,
  occupiedCaption as occupiedCaptionIn,
  statusWord as statusWordIn,
  useSeatFlights,
} from "./seat-guest.js";
import { localeRuntime } from "../../i18n/runtime.js";

const t = localeRuntime.i18n.t.bind(localeRuntime.i18n);
const occupiedCaption = (
  reservation: Reservation,
  table: Table | undefined,
  now: Date,
  seated = false
) => occupiedCaptionIn(reservation, table, now, t, seated);
const statusWord = (reservation: Reservation, seated: boolean) =>
  statusWordIn(reservation, seated, t);

const START = "2026-09-04T19:00:00.000Z";
const END = "2026-09-04T21:00:00.000Z";
const MINUTE = 60_000;

const at = (iso: string, deltaMs = 0): Date => new Date(new Date(iso).getTime() + deltaMs);

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "r1",
    date: "2026-09-04",
    startTime: START,
    endTime: END,
    partySize: 4,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Priya Shah",
    guestEmail: null,
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "t4",
    venueId: "venue-1",
    createdAt: START,
    updatedAt: START,
    ...overrides,
  };
}

function makeTable(overrides: Partial<Table> = {}): Table {
  return {
    id: "t4",
    name: "T5",
    tableNumber: null,
    capacity: 4,
    minCovers: 1,
    maxCovers: null,
    location: null,
    isActive: true,
    priority: 1,
    status: "OCCUPIED",
    venueId: "venue-1",
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: START,
    updatedAt: START,
    ...overrides,
  };
}

describe("occupiedCaption", () => {
  it("is null once the party is still at its own table past endTime, running over (#5270)", () => {
    const reservation = makeReservation();
    const table = makeTable({ status: "OCCUPIED" });

    // The party is running one minute over its 19:00-21:00 slot; the table hasn't turned.
    expect(occupiedCaption(reservation, table, at(END, MINUTE))).toBeNull();
  });

  it("still explains a missing Seat Guest when a different, earlier party occupies the table", () => {
    const reservation = makeReservation();
    const table = makeTable({ status: "OCCUPIED" });

    // 30 minutes before this reservation's own start — any OCCUPIED reading here belongs to
    // whichever party is still there, not to this reservation.
    expect(occupiedCaption(reservation, table, at(START, -30 * MINUTE))).toBe(
      "T5 is still occupied — turn it or move the party."
    );
  });

  it("is null for a party seated well before its time (#14427)", () => {
    const reservation = makeReservation({ seatedTableIds: ["t1"] });
    const table = makeTable({ status: "OCCUPIED" });

    expect(occupiedCaption(reservation, table, at(START, -40 * MINUTE))).toBeNull();
  });

  it("is null once seated (within the 15-minute-early to endTime window)", () => {
    const reservation = makeReservation();
    const table = makeTable({ status: "OCCUPIED" });

    expect(occupiedCaption(reservation, table, at(START, -15 * MINUTE), true)).toBeNull();
    expect(occupiedCaption(reservation, table, at(START), true)).toBeNull();
    expect(occupiedCaption(reservation, table, at(END), true)).toBeNull();
  });

  it("explains it at the party's own time too, when another party still has the table (#14828)", () => {
    const reservation = makeReservation();
    const table = makeTable({ status: "OCCUPIED" });

    expect(occupiedCaption(reservation, table, at(START, 5 * MINUTE))).toBe(
      "T5 is still occupied — turn it or move the party."
    );
  });

  it("is null when the button is present (table not OCCUPIED)", () => {
    const reservation = makeReservation();
    const table = makeTable({ status: "AVAILABLE" });

    expect(occupiedCaption(reservation, table, at(START, -30 * MINUTE))).toBeNull();
  });

  it("is null for a status outside PENDING/CONFIRMED even on an OCCUPIED table", () => {
    const reservation = makeReservation({ status: "COMPLETED" });
    const table = makeTable({ status: "OCCUPIED" });

    expect(occupiedCaption(reservation, table, at(START, -30 * MINUTE))).toBeNull();
  });

  it("is null when the reservation's table is unknown (undefined)", () => {
    const reservation = makeReservation();

    expect(occupiedCaption(reservation, undefined, at(START, -30 * MINUTE))).toBeNull();
  });

  it("still shows for a PENDING party whose table is occupied, no matter the time", () => {
    const reservation = makeReservation({ status: "PENDING" });
    const table = makeTable({ status: "OCCUPIED" });

    // PENDING reservations never derive as "seated" (isSeated requires CONFIRMED), so the
    // own-party grace window in occupiedCaption must not apply to them either.
    expect(occupiedCaption(reservation, table, at(END, MINUTE))).toBe(
      "T5 is still occupied — turn it or move the party."
    );
  });
});

describe("findReservationTable / statusWord (unchanged behaviour)", () => {
  it("finds the reservation's table by id", () => {
    const reservation = makeReservation({ tableId: "t4" });
    const table = makeTable({ id: "t4" });

    expect(findReservationTable(reservation, [table])).toBe(table);
  });

  it("statusWord reads 'Seated' when seated, regardless of underlying status", () => {
    const reservation = makeReservation({ status: "CONFIRMED" });

    expect(statusWord(reservation, true)).toBe("Seated");
    expect(statusWord(reservation, false)).toBe("Confirmed");
  });
});

describe("useSeatFlights (#8031)", () => {
  function deferred() {
    let resolve: () => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  const flightsFor = (currentId: string | null) =>
    renderHook(({ id }) => useSeatFlights(id), { initialProps: { id: currentId } });

  it("is in flight for the reservation it was sent for, and no other", () => {
    const { result } = flightsFor("bob");
    act(() => void result.current.run("bob", () => deferred().promise));

    expect(result.current.seating("bob")).toBe(true);
    expect(result.current.seating("carol")).toBe(false);
  });

  it("sends once for a reservation already in flight, and frees it when that one ends", async () => {
    const { result } = flightsFor("bob");
    const first = deferred();
    const second = vi.fn(() => Promise.resolve());
    act(() => void result.current.run("bob", () => first.promise));
    await act(() => result.current.run("bob", second));
    expect(second).not.toHaveBeenCalled();
    expect(result.current.seating("bob")).toBe(true);

    await act(async () => first.resolve());

    expect(result.current.seating("bob")).toBe(false);
  });

  it("keeps a failure for the reservation it failed for", async () => {
    const { result } = flightsFor("bob");
    await act(() => result.current.run("bob", () => Promise.reject(new Error("boom"))));

    expect(result.current.failure("bob")).not.toBeNull();
    expect(result.current.failure("carol")).toBeNull();
  });

  it("drops a failure when another reservation becomes current", async () => {
    const { result, rerender } = flightsFor("bob");
    await act(() => result.current.run("bob", () => Promise.reject(new Error("boom"))));

    rerender({ id: "carol" });
    expect(result.current.failure("carol")).toBeNull();
    rerender({ id: "bob" });
    expect(result.current.failure("bob")).toBeNull();
  });

  it("does not keep a failure that lands while another reservation is current", async () => {
    const { result, rerender } = flightsFor("bob");
    const seat = deferred();
    act(() => void result.current.run("bob", () => seat.promise));

    rerender({ id: "carol" });
    await act(async () => seat.reject(new Error("boom")));
    rerender({ id: "bob" });

    expect(result.current.failure("bob")).toBeNull();
    expect(result.current.seating("bob")).toBe(false);
  });
});
