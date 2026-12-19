import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Hold lifecycle around a deposit (ADR-040, #10479): the one-time extension and the release of
// an unpaid hold's PaymentIntent when the hold runs out.
vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      reservationHold: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
        updateMany: vi.fn(),
        delete: vi.fn(),
        deleteMany: vi.fn(),
      },
    },
  });
});

vi.mock("./availability.js", () => ({ availabilityService: {} }));

import { holdService } from "./hold.js";
import { setHoldExpiryHandler } from "./hold-expiry.js";
import { prisma } from "./database.js";

const NOW = new Date("2026-05-05T18:00:00Z");

const makePrismaHold = (overrides: Record<string, unknown> = {}) => ({
  id: "hold-1",
  venueId: "venue-1",
  tableId: "table-1",
  date: new Date("2026-05-05"),
  startTime: new Date("2026-05-05T22:00:00Z"),
  endTime: new Date("2026-05-05T23:30:00Z"),
  partySize: 2,
  sessionId: "session-abc",
  expiresAt: new Date(NOW.getTime() + 60 * 1000),
  createdAt: NOW,
  memberWindow: false,
  ...overrides,
});

describe("hold payment lifecycle", () => {
  const handler = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    handler.mockResolvedValue(undefined);
    setHoldExpiryHandler(handler);
  });

  afterEach(() => {
    vi.useRealTimers();
    setHoldExpiryHandler(async () => undefined);
  });

  describe("extendForPayment", () => {
    it("resets expiry to 10 minutes from now for the owning session of a live hold", async () => {
      vi.mocked(prisma.reservationHold.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: new Date(NOW.getTime() + 10 * 60 * 1000) }) as never
      );

      const hold = await holdService.extendForPayment("hold-1", "session-abc");

      expect(prisma.reservationHold.updateMany).toHaveBeenCalledWith({
        where: { id: "hold-1", sessionId: "session-abc", expiresAt: { gt: NOW } },
        data: { expiresAt: new Date(NOW.getTime() + 10 * 60 * 1000) },
      });
      expect(hold?.expiresAt).toBe(new Date(NOW.getTime() + 10 * 60 * 1000).toISOString());
    });

    it("returns null and extends nothing when the hold already ran out", async () => {
      vi.mocked(prisma.reservationHold.updateMany).mockResolvedValueOnce({ count: 0 } as never);

      expect(await holdService.extendForPayment("hold-1", "session-abc")).toBeNull();
    });
  });

  describe("expiry", () => {
    it("hands an expired hold to the expiry handler before getById deletes it", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: new Date(NOW.getTime() - 1000) }) as never
      );
      vi.mocked(prisma.reservationHold.delete).mockResolvedValueOnce(undefined as never);

      expect(await holdService.getById("hold-1")).toBeNull();

      expect(handler).toHaveBeenCalledWith([{ id: "hold-1", venueId: "venue-1" }]);
      expect(handler.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(prisma.reservationHold.delete).mock.invocationCallOrder[0]!
      );
    });

    it("hands every expired hold to the handler before cleanupExpired deletes them", async () => {
      vi.mocked(prisma.reservationHold.findMany).mockResolvedValueOnce([
        { id: "hold-1", venueId: "venue-1" },
        { id: "hold-2", venueId: "venue-2" },
      ] as never);
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValueOnce({ count: 2 } as never);

      expect(await holdService.cleanupExpired()).toBe(2);

      expect(handler).toHaveBeenCalledWith([
        { id: "hold-1", venueId: "venue-1" },
        { id: "hold-2", venueId: "venue-2" },
      ]);
      expect(handler.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(prisma.reservationHold.deleteMany).mock.invocationCallOrder[0]!
      );
    });
  });
});
