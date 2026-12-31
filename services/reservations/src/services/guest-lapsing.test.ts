/**
 * The on-demand lapsing list (`GET /guests/lapsing`) offers "Send win-back" per row (#14393).
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    $executeRawUnsafe: vi.fn().mockResolvedValue(0),
    venue: { findUnique: vi.fn().mockResolvedValue(null) },
    guest: { findMany: vi.fn() },
    reservation: { findMany: vi.fn() },
  };
  return createMockDatabaseService({
    prisma: { ...tx, $transaction: vi.fn(async (fn: (client: unknown) => unknown) => fn(tx)) },
  });
});

import { guestService } from "./guest.js";
import { prisma } from "./database.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function lapsedGuest(id: string) {
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    phone: null,
    communicationPreference: "both",
    // Weekly, then nothing for 60 days.
    reservations: [74, 67, 60].map((ago) => ({ startTime: new Date(Date.now() - ago * DAY_MS) })),
  };
}

describe("guestService.scanLapsedGuests", () => {
  it("leaves out a guest who is already booked to come back", async () => {
    vi.mocked(prisma.guest.findMany).mockResolvedValue([
      lapsedGuest("booked"),
      lapsedGuest("away"),
    ] as never);
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([
      {
        guestId: "booked",
        guestEmail: null,
        guestPhone: null,
        status: "CONFIRMED",
        startTime: new Date(Date.now() + 3 * DAY_MS),
      },
    ] as never);
    const emit = vi.fn();

    const lapsing = await guestService.scanLapsedGuests("venue-1", emit);

    expect(lapsing.map((g) => g.guestId)).toEqual(["away"]);
    expect(emit).toHaveBeenCalledWith("venue-1", lapsing);
  });

  it("reads a Big Table event over several tables as one visit (#15293)", async () => {
    const visit = (ago: number, eventId: string | null) => ({
      startTime: new Date(Date.now() - ago * DAY_MS),
      eventId,
    });
    const event = [visit(40, "evt_1"), visit(40, "evt_1"), visit(40, "evt_1")];
    vi.mocked(prisma.guest.findMany).mockResolvedValue([
      // Comes every 30 days, so 40 days away is not a lapse.
      { ...lapsedGuest("monthly"), reservations: [visit(100, null), visit(70, null), ...event] },
    ] as never);
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([]);

    expect(await guestService.scanLapsedGuests("venue-1", vi.fn())).toEqual([]);
    expect(prisma.guest.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          reservations: expect.objectContaining({ select: { startTime: true, eventId: true } }),
        }),
      })
    );
  });

  it("matches a booking typed without the venue's country code (#14400)", async () => {
    vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
      settings: {
        profile: {
          address: {
            line1: "1 Main St",
            city: "Austin",
            region: "TX",
            postalCode: "78701",
            country: "US",
          },
        },
      },
    } as never);
    vi.mocked(prisma.guest.findMany).mockResolvedValue([
      { ...lapsedGuest("booked"), phone: "+15551234567" },
      lapsedGuest("away"),
    ] as never);
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([
      {
        guestId: null,
        guestEmail: null,
        guestPhone: "(555) 123-4567",
        status: "CONFIRMED",
        startTime: new Date(Date.now() + 3 * DAY_MS),
      },
    ] as never);

    const lapsing = await guestService.scanLapsedGuests("venue-1", vi.fn());

    expect(lapsing.map((g) => g.guestId)).toEqual(["away"]);
  });

  it("leaves out a guest who dined recently though the visit was never completed (#14395)", async () => {
    vi.mocked(prisma.guest.findMany).mockResolvedValue([
      lapsedGuest("dined"),
      lapsedGuest("away"),
    ] as never);
    const booking = (guestId: string, daysAgo: number) => ({
      guestId,
      guestEmail: null,
      guestPhone: null,
      status: "CONFIRMED",
      startTime: new Date(Date.now() - daysAgo * DAY_MS),
    });
    // Both come weekly: two weeks without a visit is a lapse.
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([
      booking("dined", 5),
      booking("away", 20),
    ] as never);

    const lapsing = await guestService.scanLapsedGuests("venue-1", vi.fn());

    expect(lapsing.map((g) => g.guestId)).toEqual(["away"]);
    const { where } = vi.mocked(prisma.reservation.findMany).mock.lastCall![0]!;
    const from = (where!.startTime as { gt: Date }).gt.getTime();
    expect(Math.round((Date.now() - from) / DAY_MS)).toBe(14);
  });
});
