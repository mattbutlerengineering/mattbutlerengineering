import { describe, it, expect } from "vitest";
import {
  toReservation,
  toTable,
  serializeManagedReservation,
  withoutGuestLink,
} from "./serializers.js";

const NOW = new Date("2026-06-14T18:00:00Z");

function makePrismaTable(overrides: Record<string, unknown> = {}) {
  return {
    id: "table-1",
    name: "Table 1",
    tableNumber: "1",
    capacity: 4,
    minCovers: 1,
    maxCovers: 6,
    location: "Main Floor",
    isActive: true,
    priority: 0,
    status: "AVAILABLE",
    venueId: "venue-1",
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makePrismaReservation(overrides: Record<string, unknown> = {}) {
  return {
    id: "res-1",
    date: new Date("2026-06-14"),
    startTime: new Date("2026-06-14T19:00:00Z"),
    endTime: new Date("2026-06-14T21:00:00Z"),
    partySize: 2,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    occasion: null,
    seatingPreference: null,
    guestName: "Jane Doe",
    guestEmail: "jane@example.com",
    guestPhone: null,
    guestId: null,
    userId: null,
    tableId: "table-1",
    table: makePrismaTable(),
    guest: null,
    venueId: "venue-1",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("toTable", () => {
  it("maps a Prisma table row to a domain Table", () => {
    const result = toTable(makePrismaTable());

    expect(result.id).toBe("table-1");
    expect(result.name).toBe("Table 1");
    expect(result.status).toBe("AVAILABLE");
    expect(result.createdAt).toBe(NOW.toISOString());
    expect(result.updatedAt).toBe(NOW.toISOString());
  });
});

describe("toTable characterization", () => {
  it("emits all 19 fields with ISO timestamps and passes nullable and JSON fields through", () => {
    const shapeMetadata = { shape: "round", x: 10, y: 20, width: 80, height: 80, rotation: 0 };
    const row = makePrismaTable({
      tableNumber: "12",
      maxCovers: 6,
      location: "patio",
      isActive: false,
      priority: 3,
      status: "DIRTY",
      floorPlanId: "fp-1",
      upgradeFeeCents: 2500,
      minimumSpendCents: 15000,
      shapeMetadata,
    });

    expect(toTable(row)).toEqual({
      id: row.id,
      name: row.name,
      tableNumber: "12",
      capacity: row.capacity,
      minCovers: row.minCovers,
      maxCovers: 6,
      location: "patio",
      isActive: false,
      priority: 3,
      status: "DIRTY",
      venueId: row.venueId,
      floorPlanId: "fp-1",
      sectionId: null,
      features: [],
      upgradeFeeCents: 2500,
      minimumSpendCents: 15000,
      shapeMetadata,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    expect(Object.keys(toTable(row))).toHaveLength(19);
  });

  it("keeps nulls as null", () => {
    const result = toTable(
      makePrismaTable({
        tableNumber: null,
        maxCovers: null,
        location: null,
        venueId: null,
        floorPlanId: null,
        shapeMetadata: null,
      })
    );
    expect(result).toMatchObject({
      tableNumber: null,
      maxCovers: null,
      location: null,
      venueId: null,
      floorPlanId: null,
      shapeMetadata: null,
    });
  });
});

describe("toReservation", () => {
  it("maps a Prisma reservation row to a domain Reservation", () => {
    const result = toReservation(makePrismaReservation());

    expect(result.id).toBe("res-1");
    expect(result.status).toBe("CONFIRMED");
    expect(result.guestName).toBe("Jane Doe");
    expect(result.date).toBe("2026-06-14");
    expect(result.startTime).toBe(new Date("2026-06-14T19:00:00Z").toISOString());
    expect(result.createdAt).toBe(NOW.toISOString());
  });

  it("carries the staff override reason, and null for an ordinary booking", () => {
    const overridden = toReservation(makePrismaReservation({ overrideReason: "Regulars" }));
    expect(overridden.overrideReason).toBe("Regulars");
    expect(toReservation(makePrismaReservation()).overrideReason).toBeNull();
  });

  it("carries the language the guest booked in, which their emails are written in (#14727)", () => {
    expect(toReservation(makePrismaReservation({ locale: "fr-CA" })).locale).toBe("fr-CA");
  });

  it("carries the origin host, and null when the booking has none (#7892)", () => {
    const branded = toReservation(makePrismaReservation({ originHost: "eat-sheet.com" }));
    expect(branded.originHost).toBe("eat-sheet.com");
    expect(toReservation(makePrismaReservation()).originHost).toBeNull();
  });

  it("includes mapped table when present", () => {
    const result = toReservation(makePrismaReservation());

    expect(result.table).toBeDefined();
    expect(result.table!.id).toBe("table-1");
    expect(result.table!.createdAt).toBe(NOW.toISOString());
  });

  it("omits table when not present", () => {
    const result = toReservation(makePrismaReservation({ table: undefined }));
    expect(result.table).toBeUndefined();
  });

  // Regression: confirm-hold (public booking path) previously omitted the guest field
  it("includes guest field when guest relation is present", () => {
    const reservation = makePrismaReservation({
      guest: { visitCount: 3, communicationPreference: "email_only" },
    });
    const result = toReservation(reservation);

    expect(result.guest).toEqual({
      visitCount: 3,
      communicationPreference: "email_only",
    });
  });

  it("sets guest to null when guest relation is null", () => {
    const result = toReservation(makePrismaReservation({ guest: null }));
    expect(result.guest).toBeNull();
  });

  it("sets guest to undefined when guest relation is absent", () => {
    const { guest: _guest, ...withoutGuest } = makePrismaReservation();
    const result = toReservation(withoutGuest as Parameters<typeof toReservation>[0]);
    // When no guest key exists, the property should be absent or null
    expect(result.guest == null).toBe(true);
  });
});

describe("toReservation inviteRsvp", () => {
  const invite = (rsvps: string[], revokedAt: Date | null = null) => ({
    revokedAt,
    rsvps: rsvps.map((status) => ({ status })),
  });

  it("counts IN rsvps against the party size on a live invite", () => {
    const result = toReservation(
      makePrismaReservation({ partySize: 6, invites: [invite(["IN", "OUT", "IN"])] })
    );
    expect(result.inviteRsvp).toEqual({ in: 2, partySize: 6 });
  });

  it("is null when the reservation has no invite", () => {
    expect(toReservation(makePrismaReservation()).inviteRsvp).toBeNull();
    expect(toReservation(makePrismaReservation({ invites: [] })).inviteRsvp).toBeNull();
  });

  it("ignores a revoked invite", () => {
    const result = toReservation(makePrismaReservation({ invites: [invite(["IN"], NOW)] }));
    expect(result.inviteRsvp).toBeNull();
  });

  it("counts IN across every live link of the booking (#14649)", () => {
    const result = toReservation(
      makePrismaReservation({
        partySize: 6,
        invites: [invite(["IN"]), invite(["IN"], NOW), invite(["IN", "OUT", "IN"])],
      })
    );
    expect(result.inviteRsvp).toEqual({ in: 3, partySize: 6 });
  });

  it("is zero IN for a live invite nobody has answered", () => {
    const result = toReservation(makePrismaReservation({ invites: [invite([])] }));
    expect(result.inviteRsvp).toEqual({ in: 0, partySize: 2 });
  });
});

describe("serializeManagedReservation", () => {
  it("withholds cancellation fields and phone from the guest-facing manage view", () => {
    const reservation = toReservation(
      makePrismaReservation({
        guestPhone: "+15550001111",
        cancellationReason: "guest_request",
        cancellationNote: "plans changed",
      })
    );

    const view = serializeManagedReservation(reservation);

    expect(view).not.toHaveProperty("guestPhone");
    expect(view).not.toHaveProperty("cancellationReason");
    expect(view).not.toHaveProperty("cancellationNote");
    expect(view).not.toHaveProperty("table");
    expect(view).not.toHaveProperty("guest");
    expect(view).toEqual({
      id: reservation.id,
      date: reservation.date,
      startTime: reservation.startTime,
      endTime: reservation.endTime,
      partySize: reservation.partySize,
      guestName: reservation.guestName,
      guestEmail: reservation.guestEmail,
      status: reservation.status,
      notes: reservation.notes,
    });
  });
});

describe("withoutGuestLink", () => {
  const linkedRow = () =>
    makePrismaReservation({
      guestId: "gst_1",
      guest: { visitCount: 12, communicationPreference: "email_only", unsubscribed: false },
    });

  /** Every key except the two the scrub owns. */
  const others = (reservation: object) =>
    Object.fromEntries(
      Object.entries(reservation).filter(([key]) => key !== "guestId" && key !== "guest")
    );

  it("nulls guestId and guest on a linked reservation and leaves every other key as it was", () => {
    const linked = toReservation(linkedRow());

    const scrubbed = withoutGuestLink(linked);

    expect(scrubbed.guestId).toBeNull();
    expect(scrubbed.guest).toBeNull();
    expect(others(scrubbed)).toStrictEqual(others(linked));
    expect(Object.keys(scrubbed).sort()).toEqual(Object.keys(linked).sort());
  });

  it("returns a value-equal reservation when there was no link to scrub", () => {
    const unlinked = toReservation(makePrismaReservation());

    expect(withoutGuestLink(unlinked)).toStrictEqual(unlinked);
  });

  it("never mutates its input and always returns a new reference", () => {
    const linked = toReservation(linkedRow());
    const before = structuredClone(linked);

    const scrubbed = withoutGuestLink(linked);

    expect(scrubbed).not.toBe(linked);
    expect(linked).toStrictEqual(before);
    expect(linked.guestId).toBe("gst_1");
    expect(linked.guest).toEqual({
      visitCount: 12,
      communicationPreference: "email_only",
      unsubscribed: false,
    });
  });
});
