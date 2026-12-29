import { describe, it, expect, vi } from "vitest";
import { hasUpcomingGuestReservation, upcomingReservationWhere } from "./upcoming-reservation.js";

const NOW = new Date("2026-05-01T19:00:00Z");

interface Row {
  tableId: string;
  combinationTableIds?: string[];
  status: string;
  endTime: Date;
}

/** Evaluates the clauses the rule uses, the way Postgres would. */
function matches(row: Row): boolean {
  const where = upcomingReservationWhere(["t1"], NOW) as {
    OR: [
      { tableId: { in: string[] } },
      { combination: { members: { some: { tableId: { in: string[] } } } } },
    ];
    status: { notIn: string[] };
    endTime: { gt: Date };
  };
  const [byTable, byCombo] = where.OR;
  const comboIds = byCombo.combination.members.some.tableId.in;
  const tableMatches =
    byTable.tableId.in.includes(row.tableId) ||
    Boolean(row.combinationTableIds?.some((id) => comboIds.includes(id)));
  return tableMatches && !where.status.notIn.includes(row.status) && row.endTime > where.endTime.gt;
}

const later = new Date("2026-05-01T20:00:00Z");
const earlier = new Date("2026-05-01T18:00:00Z");

describe("upcomingReservationWhere", () => {
  // There is no SEATED status: a seated party is a CONFIRMED booking that has started.
  it("counts a seated booking still in progress", () => {
    expect(matches({ tableId: "t1", status: "CONFIRMED", endTime: later })).toBe(true);
  });

  it.each(["CANCELLED", "NO_SHOW", "COMPLETED"])("ignores a %s booking", (status) => {
    expect(matches({ tableId: "t1", status, endTime: later })).toBe(false);
  });

  it("ignores a booking that has already ended", () => {
    expect(matches({ tableId: "t1", status: "CONFIRMED", endTime: earlier })).toBe(false);
  });

  it("only looks at the named tables", () => {
    expect(matches({ tableId: "t2", status: "CONFIRMED", endTime: later })).toBe(false);
  });

  it("matches a table occupied as a secondary member of a table combination", () => {
    expect(
      matches({
        tableId: "t2",
        combinationTableIds: ["t2", "t1"],
        status: "CONFIRMED",
        endTime: later,
      })
    ).toBe(true);
  });
});

describe("hasUpcomingGuestReservation (#14398)", () => {
  const guest = {
    id: "g1",
    venueId: "v1",
    email: "Alice@Example.com",
    phone: "+1 (555) 010-0123",
  };
  const booking = { guestId: null, guestEmail: null, guestPhone: null };
  const dbWith = (rows: object[]) => ({
    reservation: { findMany: vi.fn().mockResolvedValue(rows) },
    venue: {
      findUnique: vi.fn().mockResolvedValue({
        settings: {
          profile: {
            address: { line1: "1 Main", city: "NYC", region: "NY", postalCode: "1", country: "US" },
          },
        },
      }),
    },
  });

  it("finds a booking whose phone was typed without its country code", async () => {
    const db = dbWith([{ ...booking, guestPhone: "(212) 555-0100" }]);
    const known = { ...guest, email: null, phone: "+12125550100" };

    await expect(hasUpcomingGuestReservation(db as never, known, NOW)).resolves.toBe(true);
  });

  it("asks only for this venue's bookings that are not settled and not yet ended", async () => {
    const db = dbWith([]);

    await expect(hasUpcomingGuestReservation(db as never, guest, NOW)).resolves.toBe(false);

    expect(db.reservation.findMany.mock.calls[0]![0].where).toEqual({
      venueId: "v1",
      status: { notIn: ["CANCELLED", "NO_SHOW", "COMPLETED"] },
      endTime: { gt: NOW },
      OR: [
        { guestId: "g1" },
        { guestEmail: { in: ["Alice@Example.com"], mode: "insensitive" } },
        { guestPhone: { not: null } },
      ],
    });
  });

  it.each([
    ["guest link", { guestId: "g1" }],
    ["email in another case", { guestEmail: "alice@example.com" }],
    ["phone typed differently", { guestPhone: "+15550100123" }],
  ])("finds a booking by its %s", async (_label, match) => {
    const db = dbWith([{ ...booking, ...match }]);

    await expect(hasUpcomingGuestReservation(db as never, guest, NOW)).resolves.toBe(true);
  });

  it("ignores another guest's booking that only came back for carrying a phone", async () => {
    const db = dbWith([{ ...booking, guestId: "g2", guestPhone: "+15559999999" }]);

    await expect(hasUpcomingGuestReservation(db as never, guest, NOW)).resolves.toBe(false);
  });

  it("matches on the guest link alone when the guest has no contact details", async () => {
    const db = dbWith([]);

    await hasUpcomingGuestReservation(db as never, { ...guest, email: null, phone: null }, NOW);

    expect(db.reservation.findMany.mock.calls[0]![0].where.OR).toEqual([{ guestId: "g1" }]);
  });
});
