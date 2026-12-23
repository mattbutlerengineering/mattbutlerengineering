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
    handler.mockImplementation(async (holds: { id: string }[]) => holds.map((h) => h.id));
    setHoldExpiryHandler(handler);
  });

  afterEach(() => {
    vi.useRealTimers();
    setHoldExpiryHandler(async (holds) => holds.map((h) => h.id));
  });

  describe("extendForPayment", () => {
    const until = new Date(NOW.getTime() + 10 * 60 * 1000);

    it("moves a live hold's expiry to the given time for the owning session", async () => {
      vi.mocked(prisma.reservationHold.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: until }) as never
      );

      const hold = await holdService.extendForPayment("hold-1", "session-abc", until);

      expect(prisma.reservationHold.updateMany).toHaveBeenCalledWith({
        where: { id: "hold-1", sessionId: "session-abc", expiresAt: { gt: NOW, lt: until } },
        data: { expiresAt: until },
      });
      expect(hold?.expiresAt).toBe(until.toISOString());
    });

    it("is idempotent: a repeat finds the hold already at that time and still returns it", async () => {
      vi.mocked(prisma.reservationHold.updateMany).mockResolvedValueOnce({ count: 0 } as never);
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: until }) as never
      );

      const hold = await holdService.extendForPayment("hold-1", "session-abc", until);

      expect(hold?.expiresAt).toBe(until.toISOString());
    });

    it("returns null when the hold already ran out", async () => {
      vi.mocked(prisma.reservationHold.updateMany).mockResolvedValueOnce({ count: 0 } as never);
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: new Date(NOW.getTime() - 1000) }) as never
      );

      expect(await holdService.extendForPayment("hold-1", "session-abc", until)).toBeNull();
    });

    it("returns null for a hold that is gone or belongs to another session", async () => {
      vi.mocked(prisma.reservationHold.updateMany).mockResolvedValue({ count: 0 } as never);
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(null as never);
      expect(await holdService.extendForPayment("hold-1", "session-abc", until)).toBeNull();

      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ sessionId: "someone-else" }) as never
      );
      expect(await holdService.extendForPayment("hold-1", "session-abc", until)).toBeNull();
    });
  });

  describe("expiry", () => {
    it("hands an expired hold to the expiry handler before getById deletes it", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: new Date(NOW.getTime() - 1000) }) as never
      );
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValueOnce({ count: 1 } as never);

      expect(await holdService.getById("hold-1")).toBeNull();

      expect(handler).toHaveBeenCalledWith([{ id: "hold-1", venueId: "venue-1" }]);
      expect(handler.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(prisma.reservationHold.deleteMany).mock.invocationCallOrder[0]!
      );
    });

    it("keeps the hold row when its deposit could not be released, so the next read retries", async () => {
      handler.mockResolvedValueOnce([]);
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: new Date(NOW.getTime() - 1000) }) as never
      );

      expect(await holdService.getById("hold-1")).toBeNull();

      expect(prisma.reservationHold.deleteMany).not.toHaveBeenCalled();
    });

    it("deletes only the expired holds whose release succeeded, by id", async () => {
      vi.mocked(prisma.reservationHold.findMany).mockResolvedValueOnce([
        { id: "hold-1", venueId: "venue-1" },
        { id: "hold-2", venueId: "venue-2" },
      ] as never);
      handler.mockResolvedValueOnce(["hold-1"]);
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValueOnce({ count: 1 } as never);

      expect(await holdService.cleanupExpired()).toBe(1);

      expect(handler).toHaveBeenCalledWith([
        { id: "hold-1", venueId: "venue-1" },
        { id: "hold-2", venueId: "venue-2" },
      ]);
      expect(prisma.reservationHold.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ["hold-1"] } },
      });
      expect(handler.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(prisma.reservationHold.deleteMany).mock.invocationCallOrder[0]!
      );
    });

    it("works through a capped batch, oldest first", async () => {
      vi.mocked(prisma.reservationHold.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValueOnce({ count: 0 } as never);

      await holdService.cleanupExpired();

      expect(prisma.reservationHold.findMany).toHaveBeenCalledWith({
        where: { expiresAt: { lt: NOW } },
        select: {
          id: true,
          venueId: true,
          date: true,
          startTime: true,
          endTime: true,
          tableId: true,
        },
        orderBy: { expiresAt: "asc" },
        take: 50,
      });
    });
  });
});
