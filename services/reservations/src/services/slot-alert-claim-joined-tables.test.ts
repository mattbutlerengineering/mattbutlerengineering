import { describe, it, expect, vi } from "vitest";
import { createDefaultSlotAlertService } from "./slot-alert-backfill.js";
import { holdService } from "./hold.js";

const day = "2027-02-05";
const table = (id: string) => ({
  id,
  name: id,
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
  isActive: true,
  priority: 1,
});

/** Two four-tops that only seat a party of six when joined. */
const snapshotV2 = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("./availability-snapshot.js", () => ({
  loadAvailabilitySnapshot: vi.fn(async () => ({
    snapshotV2: snapshotV2.current,
    venueSettings: {},
  })),
}));

const alert = {
  id: "alert-1",
  venueId: "venue-1",
  date: day,
  partySize: 6,
  status: "NOTIFIED",
  holdId: "hold-1",
  claimToken: "token-1",
  guestEmail: "guest@example.com",
  guestPhone: null,
};

vi.mock("./database.js", () => ({
  prisma: {
    slotAlert: {
      findUnique: vi.fn(async () => alert),
      update: vi.fn(async () => ({ ...alert, status: "CLAIMED" })),
      updateMany: vi.fn(async () => ({ count: 0 })),
      findMany: vi.fn(async () => []),
    },
    venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: "UTC" })) },
  },
}));

describe("createDefaultSlotAlertService claim on joined tables", () => {
  it("claims the table combination the offer holds", async () => {
    snapshotV2.current = {
      timezone: "UTC",
      config: {
        weeklySchedules: [{ id: "w", name: "Regular", isDefault: true }],
        weeklyScheduleServices: [],
        venueServices: [{ id: "v", name: "Dinner", position: 0 }],
        dateExceptions: [
          {
            id: "e",
            kind: "different_hours",
            startsOn: day,
            endsOn: day,
            source: "manual",
            deletedAt: null,
            services: {
              version: 1,
              services: [
                {
                  venueServiceId: "v",
                  opensAt: 17 * 60,
                  lastSeatingAt: 22 * 60,
                  closesAt: 23 * 60,
                  seating: { version: 1, interval: 30 },
                  bookingTypes: ["online"],
                  rules: {},
                },
              ],
            },
          },
        ],
        availabilityBlocks: [],
        availabilityBlockTables: [],
      },
      tables: [table("t1"), table("t2")],
      combinations: [
        {
          id: "combo-1",
          name: "t1 + t2",
          tableIds: ["t1", "t2"],
          minSeats: 5,
          maxSeats: 8,
          isActive: true,
        },
      ],
      reservations: [],
      holds: [],
      settings: { defaultReservationDuration: 90 },
    };
    vi.spyOn(holdService, "getById").mockResolvedValue({
      id: "hold-1",
      venueId: "venue-1",
      tableId: "t1",
      combinationId: "combo-1",
      date: day,
      startTime: `${day}T19:00:00.000Z`,
      endTime: `${day}T20:30:00.000Z`,
      partySize: 6,
      sessionId: "session-1",
      expiresAt: "2027-01-01T12:15:00.000Z",
    } as never);

    const res = await createDefaultSlotAlertService().claimByToken(
      "venue-1",
      "token-1",
      new Date("2027-01-01T12:00:00.000Z")
    );

    expect(res).toMatchObject({ ok: true });
  });
});
