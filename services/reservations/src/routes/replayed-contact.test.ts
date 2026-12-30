import { describe, expect, it } from "vitest";
import type { Reservation } from "@mbe/types";
import { replayedBooking, typedTheBookingsContact } from "./replayed-contact.js";

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "res-1",
    date: "2026-12-30",
    startTime: "19:00",
    endTime: "21:00",
    partySize: 2,
    status: "CONFIRMED",
    notes: "window seat please",
    cancellationReason: null,
    cancellationNote: null,
    overrideReason: null,
    guestName: "John Doe",
    guestEmail: "john@example.com",
    guestPhone: "+15550001111",
    guestId: "guest-1",
    userId: null,
    occasion: "birthday",
    seatingPreference: "window",
    tableId: "table-1",
    venueId: "venue-1",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("typedTheBookingsContact", () => {
  it("matches when the caller retypes the booking's own name, email and phone", () => {
    const reservation = makeReservation();
    expect(
      typedTheBookingsContact(reservation, {
        name: "John Doe",
        email: "john@example.com",
        phone: "+15550001111",
      })
    ).toBe(true);
  });

  it("matches the booking's own email regardless of letter case, like every other email check (services/reservations/src/services/email-match.ts)", () => {
    const reservation = makeReservation({ guestEmail: "John@Example.com" });
    expect(
      typedTheBookingsContact(reservation, {
        name: "John Doe",
        email: "john@example.com",
        phone: "+15550001111",
      })
    ).toBe(true);
  });

  it("does not match a different email", () => {
    const reservation = makeReservation();
    expect(
      typedTheBookingsContact(reservation, {
        name: "John Doe",
        email: "someone-else@example.com",
        phone: "+15550001111",
      })
    ).toBe(false);
  });

  it("does not match a different name or phone", () => {
    const reservation = makeReservation();
    expect(
      typedTheBookingsContact(reservation, {
        name: "Jane Doe",
        email: "john@example.com",
        phone: "+15550001111",
      })
    ).toBe(false);
    expect(
      typedTheBookingsContact(reservation, {
        name: "John Doe",
        email: "john@example.com",
        phone: "+15559999999",
      })
    ).toBe(false);
  });

  it("matches when the booking and the caller both have no email, name or phone", () => {
    const reservation = makeReservation({ guestName: null, guestEmail: null, guestPhone: null });
    expect(typedTheBookingsContact(reservation, {})).toBe(true);
  });
});

describe("replayedBooking", () => {
  it("always clears staff-only cancellation and override fields", () => {
    const reservation = makeReservation({
      cancellationReason: "guest no-show",
      cancellationNote: "called ahead",
      overrideReason: "VIP override",
    });
    const result = replayedBooking(reservation, false);
    expect(result.cancellationReason).toBeNull();
    expect(result.cancellationNote).toBeNull();
    expect(result.overrideReason).toBeNull();
  });

  it("keeps the guest's own contact and notes when not withheld", () => {
    const reservation = makeReservation();
    const result = replayedBooking(reservation, false);
    expect(result.guestName).toBe("John Doe");
    expect(result.guestEmail).toBe("john@example.com");
    expect(result.guestPhone).toBe("+15550001111");
    expect(result.notes).toBe("window seat please");
    expect(result.occasion).toBe("birthday");
    expect(result.seatingPreference).toBe("window");
  });

  it("withholds the guest's contact and notes when withheld", () => {
    const reservation = makeReservation();
    const result = replayedBooking(reservation, true);
    expect(result.guestName).toBeNull();
    expect(result.guestEmail).toBeNull();
    expect(result.guestPhone).toBeNull();
    expect(result.notes).toBeNull();
    expect(result.occasion).toBeNull();
    expect(result.seatingPreference).toBeNull();
  });

  it("never withholds fields outside the documented withheld set", () => {
    const reservation = makeReservation();
    const result = replayedBooking(reservation, true);
    expect(result.id).toBe(reservation.id);
    expect(result.partySize).toBe(reservation.partySize);
    expect(result.tableId).toBe(reservation.tableId);
    expect(result.status).toBe(reservation.status);
  });
});
