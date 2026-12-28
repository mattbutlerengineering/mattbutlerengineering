/**
 * The on-demand lapsing list (`GET /guests/lapsing`) offers "Send win-back" per row (#14393).
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    $executeRawUnsafe: vi.fn().mockResolvedValue(0),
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
      { guestId: "booked", guestEmail: null, guestPhone: null },
    ] as never);
    const emit = vi.fn();

    const lapsing = await guestService.scanLapsedGuests("venue-1", emit);

    expect(lapsing.map((g) => g.guestId)).toEqual(["away"]);
    expect(emit).toHaveBeenCalledWith("venue-1", lapsing);
  });
});
