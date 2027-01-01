import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  // `recalculateVenuePositions` now wraps its raw UPDATE in `$transaction`
  // so `setVenueContext` (ADR-026 part 6) can set app.venue_id first —
  // `$transaction` invokes its callback with a `tx` reusing THIS SAME
  // `$executeRaw` mock, so existing `prisma.$executeRaw` assertions still
  // see both the set_config call and the recalc UPDATE.
  const executeRaw = vi.fn().mockResolvedValue(0);
  const executeRawUnsafe = vi.fn().mockResolvedValue(0);
  return createMockDatabaseService({
    prisma: {
      $executeRawUnsafe: executeRawUnsafe,
      $executeRaw: executeRaw,
      $transaction: vi.fn(
        (
          fn: (tx: {
            $executeRaw: typeof executeRaw;
            $executeRawUnsafe: typeof executeRawUnsafe;
          }) => unknown
        ) => fn({ $executeRaw: executeRaw, $executeRawUnsafe: executeRawUnsafe })
      ),
      venue: { findUnique: vi.fn() },
      table: { findMany: vi.fn() },
      reservation: { findMany: vi.fn() },
      reservationHold: { findMany: vi.fn().mockResolvedValue([]) },
      tableCombination: { findMany: vi.fn().mockResolvedValue([]) },
      tableEvent: { findMany: vi.fn().mockResolvedValue([]) },
      waitlistEntry: {
        count: vi.fn(),
        create: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn(),
        update: vi.fn(),
      },
    },
  });
});

// Tonight's list began at noon; anyone who joined before it is left over from an earlier day.
const DAY_START = new Date("2026-06-01T12:00:00Z");
vi.mock("./current-service-day.js", () => ({ serviceDayStart: vi.fn(async () => DAY_START) }));
vi.mock("./paused-tables.js", () => ({
  pausedTableIds: vi.fn(async () => new Set()),
  runningTurnRules: vi.fn(async () => undefined),
}));

import { waitlistService, type WaitlistEntryData } from "./waitlist.js";
import { prisma } from "./database.js";
import { pausedTableIds, runningTurnRules } from "./paused-tables.js";
import { createWaitlistNotifier } from "./waitlist-notifier.js";

const NOW = new Date("2026-06-01T18:00:00Z");
const TWO_TABLES = [
  { id: "t1", capacity: 4, minCovers: 1, maxCovers: null, isActive: true },
  { id: "t2", capacity: 4, minCovers: 1, maxCovers: null, isActive: true },
];

function makeEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: "wl-1",
    venueId: "venue-1",
    partySize: 2,
    guestName: "Jane Doe",
    guestPhone: "+15551234567",
    position: 1,
    estimatedWaitMinutes: 30,
    status: "waiting",
    notifiedAt: null,
    expiresAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("waitlistService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("create", () => {
    it("estimates the new entry's wait from table turnover at its position", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce(TWO_TABLES as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        { id: "a", partySize: 2, status: "waiting" },
        { id: "b", partySize: 2, status: "waiting" },
      ] as never);
      const created = makeEntry({ position: 3, estimatedWaitMinutes: 75 });
      vi.mocked(prisma.waitlistEntry.create).mockResolvedValueOnce(created as never);

      const result = await waitlistService.create({
        venueId: "venue-1",
        partySize: 2,
        guestName: "Jane Doe",
        guestPhone: "+15551234567",
      });

      expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith({
        where: {
          venueId: "venue-1",
          status: { in: ["waiting", "notified"] },
          createdAt: { gte: DAY_START },
        },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: { id: true, partySize: true, status: true },
      });
      // Position 3 of 2 free tables: first table again after one 75min cycle.
      expect(prisma.waitlistEntry.create).toHaveBeenCalledWith({
        data: {
          venueId: "venue-1",
          partySize: 2,
          guestName: "Jane Doe",
          guestPhone: "+15551234567",
          position: 3,
          estimatedWaitMinutes: 75,
        },
      });
      expect(result).toEqual(created);
      vi.useRealTimers();
    });

    it("stores null (never 0) when no table can seat the party", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([] as never);
      const created = makeEntry({ estimatedWaitMinutes: null });
      vi.mocked(prisma.waitlistEntry.create).mockResolvedValueOnce(created as never);

      const result = await waitlistService.create({
        venueId: "venue-1",
        partySize: 2,
        guestName: "Jane Doe",
        guestPhone: "+15551234567",
      });

      expect(prisma.waitlistEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ estimatedWaitMinutes: null }),
      });
      expect(result.estimatedWaitMinutes).toBeNull();
    });

    it("uses provided avgTurnTimeMinutes for the wait estimate", async () => {
      vi.mocked(prisma.waitlistEntry.count).mockResolvedValueOnce(0 as never);
      const created = makeEntry({ position: 1, estimatedWaitMinutes: 15 });
      vi.mocked(prisma.waitlistEntry.create).mockResolvedValueOnce(created as never);

      const result = await waitlistService.create({
        venueId: "venue-1",
        partySize: 4,
        guestName: "Sam Roe",
        guestPhone: "+15550000000",
        avgTurnTimeMinutes: 15,
      });

      expect(prisma.waitlistEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ position: 1, estimatedWaitMinutes: 15 }),
      });
      expect(result.estimatedWaitMinutes).toBe(15);
    });

    it("normalizes and persists optional guestEmail in lowercase", async () => {
      vi.mocked(prisma.waitlistEntry.count).mockResolvedValueOnce(0 as never);
      const created = makeEntry({ guestEmail: "sam@example.com" });
      vi.mocked(prisma.waitlistEntry.create).mockResolvedValueOnce(created as never);

      await waitlistService.create({
        venueId: "venue-1",
        partySize: 2,
        guestName: "Sam Roe",
        guestPhone: "+15550000000",
        guestEmail: "  Sam@Example.COM  ",
        locale: "fr-CA",
        avgTurnTimeMinutes: 15,
      });

      expect(prisma.waitlistEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ guestEmail: "sam@example.com", locale: "fr-CA" }),
      });
    });

    it("omits blank guestEmail instead of storing an empty string", async () => {
      vi.mocked(prisma.waitlistEntry.count).mockResolvedValueOnce(0 as never);
      const created = makeEntry({ guestEmail: null });
      vi.mocked(prisma.waitlistEntry.create).mockResolvedValueOnce(created as never);

      await waitlistService.create({
        venueId: "venue-1",
        partySize: 2,
        guestName: "Sam Roe",
        guestPhone: "+15550000000",
        guestEmail: "   ",
        avgTurnTimeMinutes: 15,
      });

      const createArg = vi.mocked(prisma.waitlistEntry.create).mock.calls[0]![0] as {
        data: Record<string, unknown>;
      };
      expect(createArg.data).not.toHaveProperty("guestEmail");
    });
  });

  describe("withLiveEstimates", () => {
    it("rewrites each waiting entry's estimate from current table turnover, not its stored snapshot", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce(TWO_TABLES as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([
        {
          tableId: "t2",
          status: "CONFIRMED",
          startTime: new Date(NOW.getTime() - 30 * 60_000),
          endTime: new Date(NOW.getTime() + 40 * 60_000),
        },
      ] as never);
      const entries = [
        makeEntry({ id: "a", position: 1, estimatedWaitMinutes: 999 }),
        makeEntry({ id: "b", position: 2, estimatedWaitMinutes: 999 }),
        makeEntry({ id: "c", position: 3, estimatedWaitMinutes: 999 }),
      ];

      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce(entries as never);

      const result = await waitlistService.withLiveEstimates(entries as never);

      expect(result.map((e) => e.estimatedWaitMinutes)).toEqual([0, 40, 75]);
      expect(prisma.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: { in: ["PENDING", "CONFIRMED"] } }),
        })
      );
      vi.useRealTimers();
    });

    it("replaces the stored estimate with null when no table can seat the party", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);

      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([makeEntry()] as never);

      const result = await waitlistService.withLiveEstimates([
        makeEntry({ estimatedWaitMinutes: 42 }),
      ] as never);

      expect(result[0]?.estimatedWaitMinutes).toBeNull();
    });
  });

  describe("a party that stays past its booking (#15192)", () => {
    const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

    /** The wait for a two-top whose only table is in use and whose booking ended 15 minutes ago. */
    async function quoteWithHistory(events: { toStatus: string; createdAt: Date }[]) {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([
        {
          id: "t1",
          capacity: 2,
          minCovers: 1,
          maxCovers: null,
          isActive: true,
          status: "OCCUPIED",
        },
      ] as never);
      const booking = {
        id: "r1",
        tableId: "t1",
        status: "CONFIRMED",
        startTime: ago(90),
        endTime: ago(15),
      };
      vi.mocked(prisma.reservation.findMany).mockImplementationOnce((async (args: {
        where: { endTime: { gt: Date } };
      }) => (booking.endTime > args.where.endTime.gt ? [booking] : [])) as never);
      vi.mocked(prisma.tableEvent.findMany).mockResolvedValueOnce(
        events.map((e) => ({ tableId: "t1", reservationId: "r1", ...e })) as never
      );
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([makeEntry()] as never);
      const [entry] = await waitlistService.withLiveEstimates([makeEntry()] as never);
      vi.useRealTimers();
      return entry?.estimatedWaitMinutes;
    }

    it("quotes the overstay floor while the party still sits there", async () => {
      expect(await quoteWithHistory([{ toStatus: "OCCUPIED", createdAt: ago(90) }])).toBe(10);
    });

    it("does not take a booking nobody sat for as the party at the table", async () => {
      expect(await quoteWithHistory([])).toBe(38);
    });

    it("does not count a party whose table was cleared and taken again", async () => {
      const events = [
        { toStatus: "OCCUPIED", createdAt: ago(90) },
        { toStatus: "DIRTY", createdAt: ago(20) },
      ];
      expect(await quoteWithHistory(events)).toBe(38);
    });
  });

  describe("withLiveEstimates for a single entry", () => {
    it("counts the parties ahead of it in the venue's queue", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce(TWO_TABLES as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        { id: "a", partySize: 2, status: "waiting" },
        { id: "b", partySize: 2, status: "waiting" },
        { id: "c", partySize: 2, status: "waiting" },
      ] as never);

      const result = await waitlistService.withLiveEstimates([
        makeEntry({ id: "c", position: 3 }),
      ] as never);

      expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith({
        where: {
          venueId: "venue-1",
          status: { in: ["waiting", "notified"] },
          createdAt: { gte: DAY_START },
        },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: { id: true, partySize: true, status: true },
      });
      expect(result).toHaveLength(1);
      expect(result[0]?.estimatedWaitMinutes).toBe(75);
      vi.useRealTimers();
    });
  });

  describe("listWaiting", () => {
    it("returns waiting entries for the venue ordered by position", async () => {
      const entries = [makeEntry(), makeEntry({ id: "wl-2", position: 2 })];
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce(entries as never);

      const result = await waitlistService.listWaiting("venue-1");

      expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith({
        where: { venueId: "venue-1", status: "waiting", createdAt: { gte: DAY_START } },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      });
      expect(result).toEqual(entries);
    });
  });

  describe("listActive", () => {
    it("keeps notified parties on the staff list (waiting + notified), so they can still be seated", async () => {
      const notified = makeEntry({ status: "notified", notifiedAt: NOW });
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([notified] as never);

      const result = await waitlistService.listActive("venue-1");

      expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith({
        where: {
          venueId: "venue-1",
          status: { in: ["waiting", "notified"] },
          createdAt: { gte: DAY_START },
        },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      });
      expect(result).toEqual([notified]);
    });
  });

  describe("getById", () => {
    it("returns the entry when found", async () => {
      const entry = makeEntry();
      vi.mocked(prisma.waitlistEntry.findUnique).mockResolvedValueOnce(entry as never);

      const result = await waitlistService.getById("wl-1");

      expect(prisma.waitlistEntry.findUnique).toHaveBeenCalledWith({ where: { id: "wl-1" } });
      expect(result).toEqual(entry);
    });

    it("returns null when not found", async () => {
      vi.mocked(prisma.waitlistEntry.findUnique).mockResolvedValueOnce(null as never);

      expect(await waitlistService.getById("missing")).toBeNull();
    });
  });

  describe("seat", () => {
    it("marks the entry seated and recalculates remaining venue positions", async () => {
      const seated = makeEntry({ status: "seated" });
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(seated as never);
      // Remaining waiting entries have gapped positions after the seated entry left the queue
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        { id: "wl-2", position: 2 },
        { id: "wl-3", position: 4 },
      ] as never);

      const result = await waitlistService.seat("wl-1");

      expect(prisma.waitlistEntry.update).toHaveBeenCalledWith({
        where: { id: "wl-1", status: { in: ["waiting", "notified"] } },
        data: { status: "seated" },
      });
      expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith({
        where: { venueId: "venue-1", status: "waiting", createdAt: { gte: DAY_START } },
        orderBy: [{ createdAt: "asc" }, { position: "asc" }],
        select: {
          id: true,
          venueId: true,
          partySize: true,
          guestName: true,
          guestPhone: true,
          locale: true,
          position: true,
        },
      });
      // Batched into a single $executeRaw call, plus setVenueContext's
      // set_config call (ADR-026 part 6) and the per-venue waitlist advisory lock.
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(3);
      expect(result).toEqual(seated);
    });

    it("reports each waiting entry whose position improved, with its live estimate, once", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(
        makeEntry({ status: "seated" }) as never
      );
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        {
          id: "a",
          venueId: "venue-1",
          partySize: 2,
          guestName: "A",
          guestPhone: "+1",
          locale: "fr-CA",
          position: 2,
        },
        {
          id: "b",
          venueId: "venue-1",
          partySize: 2,
          guestName: "B",
          guestPhone: "+2",
          position: 3,
        },
        {
          id: "c",
          venueId: "venue-1",
          partySize: 2,
          guestName: null,
          guestPhone: "+3",
          position: 3,
        },
      ] as never);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce(TWO_TABLES as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);
      const onImproved = vi.fn();

      await waitlistService.seat("wl-1", onImproved);

      // Gapped positions 2, 3, 3 close up to 1, 2, 3: "a" and "b" moved up, "c" did not.
      expect(onImproved).toHaveBeenCalledOnce();
      const changes = onImproved.mock.calls[0]![0] as Array<Record<string, unknown>>;
      expect(changes.map((c) => c.id)).toEqual(["a", "b"]);
      expect(changes[0]).toMatchObject({
        guestPhone: "+1",
        locale: "fr-CA",
        guestName: "A",
        previousPosition: 2,
        newPosition: 1,
        estimatedWaitMinutes: 0,
      });
      vi.useRealTimers();
    });

    it("a real 3-party queue: cancelling the head sends a position-update SMS to each party behind", async () => {
      const sendPositionUpdate = vi.fn().mockResolvedValue(undefined);
      const notifier = createWaitlistNotifier({
        smsAdapter: { sendWaitlistPositionUpdate: sendPositionUpdate } as never,
        scheduler: { schedule: vi.fn() },
        expireEntry: vi.fn(),
        listWaiting: vi.fn(),
        notifyTableReady: vi.fn(),
        markNotified: vi.fn(),
        revertNotified: vi.fn(),
        logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
      });
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(
        makeEntry({ id: "a", status: "cancelled" }) as never
      );
      // Positions as stored after "a" (position 1) left: 2 and 3, renumbered to 1 and 2.
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        {
          id: "b",
          venueId: "venue-1",
          partySize: 2,
          guestName: "B",
          guestPhone: "+2",
          position: 2,
        },
        {
          id: "c",
          venueId: "venue-1",
          partySize: 2,
          guestName: "C",
          guestPhone: "+3",
          position: 3,
        },
      ] as never);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce(TWO_TABLES as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);

      await waitlistService.cancel("a", (changes) => {
        for (const change of changes) void notifier.notifyPositionUpdate(change);
      });

      expect(sendPositionUpdate).toHaveBeenCalledTimes(2);
      expect(sendPositionUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ guestPhone: "+2", position: 1 })
      );
      expect(sendPositionUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ guestPhone: "+3", position: 2 })
      );
    });

    it("still resolves (mutation stays successful) when the estimator throws", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(
        makeEntry({ status: "seated" }) as never
      );
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        {
          id: "a",
          venueId: "venue-1",
          partySize: 2,
          guestName: "A",
          guestPhone: "+1",
          position: 2,
        },
      ] as never);
      vi.mocked(prisma.venue.findUnique).mockRejectedValueOnce(new Error("estimator boom"));
      const onImproved = vi.fn();

      const result = await waitlistService.seat("wl-1", onImproved);

      expect(result).toMatchObject({ status: "seated" });
      expect(onImproved).not.toHaveBeenCalled();
    });

    it("does not call back when no position changed", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(
        makeEntry({ status: "seated" }) as never
      );
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        {
          id: "a",
          venueId: "venue-1",
          partySize: 2,
          guestName: "A",
          guestPhone: "+1",
          position: 1,
        },
      ] as never);
      const onImproved = vi.fn();

      await waitlistService.seat("wl-1", onImproved);

      expect(onImproved).not.toHaveBeenCalled();
    });

    it("also reports improved positions after a cancel", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(
        makeEntry({ status: "cancelled" }) as never
      );
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        {
          id: "a",
          venueId: "venue-1",
          partySize: 2,
          guestName: "A",
          guestPhone: "+1",
          position: 3,
        },
      ] as never);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);
      const onImproved = vi.fn();

      await waitlistService.cancel("wl-1", onImproved);

      expect(onImproved).toHaveBeenCalledWith([
        expect.objectContaining({
          id: "a",
          previousPosition: 3,
          newPosition: 1,
          estimatedWaitMinutes: null,
        }),
      ]);
    });

    it("returns null and skips recalculation when the entry does not exist", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce({ code: "P2025" } as never);

      const result = await waitlistService.seat("missing");

      expect(result).toBeNull();
      expect(prisma.waitlistEntry.findMany).not.toHaveBeenCalled();
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it("rethrows non-P2025 errors instead of reporting them as not found", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce(new Error("db down") as never);

      await expect(waitlistService.seat("wl-1")).rejects.toThrow("db down");
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe("cancel", () => {
    it("marks the entry cancelled and recalculates remaining venue positions", async () => {
      const cancelled = makeEntry({ id: "wl-2", position: 2, status: "cancelled" });
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(cancelled as never);
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        { id: "wl-1", position: 1 },
        { id: "wl-3", position: 3 },
        { id: "wl-4", position: 4 },
      ] as never);

      const result = await waitlistService.cancel("wl-2");

      expect(prisma.waitlistEntry.update).toHaveBeenCalledWith({
        where: { id: "wl-2", status: { in: ["waiting", "notified"] } },
        data: { status: "cancelled" },
      });
      // Batched into a single $executeRaw call, plus setVenueContext's
      // set_config call (ADR-026 part 6) and the per-venue waitlist advisory lock.
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(3);
      expect(result).toEqual(cancelled);
    });

    it("returns null and skips recalculation when the entry does not exist", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce({ code: "P2025" } as never);

      const result = await waitlistService.cancel("missing");

      expect(result).toBeNull();
      expect(prisma.waitlistEntry.findMany).not.toHaveBeenCalled();
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it("rethrows non-P2025 errors instead of reporting them as not found", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce(new Error("db down") as never);

      await expect(waitlistService.cancel("wl-1")).rejects.toThrow("db down");
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe("markNotified", () => {
    it("records notified status, notifiedAt and expiresAt only from waiting, then recalculates positions", async () => {
      const notified = makeEntry({ status: "notified" });
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(notified as never);
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([] as never);

      const result = await waitlistService.markNotified("wl-1");

      expect(prisma.waitlistEntry.update).toHaveBeenCalledWith({
        where: { id: "wl-1", status: "waiting" },
        data: {
          status: "notified",
          notifiedAt: expect.any(Date),
          expiresAt: expect.any(Date),
        },
      });
      const { data } = vi.mocked(prisma.waitlistEntry.update).mock.calls[0]![0] as {
        data: { notifiedAt: Date; expiresAt: Date };
      };
      expect(data.expiresAt.getTime() - data.notifiedAt.getTime()).toBe(5 * 60 * 1000);
      expect(prisma.waitlistEntry.findMany).toHaveBeenCalled();
      expect(result).toEqual(notified);
    });

    it("returns null when the entry is no longer waiting", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce({ code: "P2025" } as never);
      expect(await waitlistService.markNotified("wl-1")).toBeNull();
      expect(prisma.waitlistEntry.findMany).not.toHaveBeenCalled();
    });

    it("rethrows non-P2025 errors instead of reporting them as not found", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce(new Error("db down") as never);

      await expect(waitlistService.markNotified("wl-1")).rejects.toThrow("db down");
      expect(prisma.waitlistEntry.findMany).not.toHaveBeenCalled();
    });
  });

  describe("markNotified position reporting", () => {
    it("reports parties behind the notified one whose position improved", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(
        makeEntry({ status: "notified" }) as never
      );
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        {
          id: "b",
          venueId: "venue-1",
          partySize: 2,
          guestName: "B",
          guestPhone: "+2",
          position: 2,
        },
      ] as never);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce(TWO_TABLES as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);
      const onImproved = vi.fn();

      await waitlistService.markNotified("wl-1", onImproved);

      expect(onImproved).toHaveBeenCalledWith([
        expect.objectContaining({ id: "b", previousPosition: 2, newPosition: 1 }),
      ]);
    });
  });

  describe("revertNotified", () => {
    it("puts a notified entry back to waiting, clears timestamps, recalculates positions", async () => {
      const waiting = makeEntry({ status: "waiting" });
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(waiting as never);
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([] as never);

      const result = await waitlistService.revertNotified("wl-1");

      expect(prisma.waitlistEntry.update).toHaveBeenCalledWith({
        where: { id: "wl-1", status: "notified" },
        data: { status: "waiting", notifiedAt: null, notifiedChannel: null, expiresAt: null },
      });
      expect(prisma.waitlistEntry.findMany).toHaveBeenCalled();
      expect(result).toEqual(waiting);
    });

    it("renumbers in join order, so a position shared with the next party cannot demote it", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(
        makeEntry({ status: "waiting" }) as never
      );
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([] as never);

      await waitlistService.revertNotified("wl-1");

      expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: [{ createdAt: "asc" }, { position: "asc" }] })
      );
    });

    it("returns null when the entry is no longer notified", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce({ code: "P2025" } as never);
      expect(await waitlistService.revertNotified("wl-1")).toBeNull();
    });

    it("rethrows non-P2025 errors instead of reporting them as not found", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce(new Error("db down") as never);

      await expect(waitlistService.revertNotified("wl-1")).rejects.toThrow("db down");
      expect(prisma.waitlistEntry.findMany).not.toHaveBeenCalled();
    });
  });

  describe("setNotifiedChannel", () => {
    it("updates notifiedChannel on a notified entry", async () => {
      const updated = makeEntry({ status: "notified", notifiedChannel: "email" });
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(updated as never);

      const result = await waitlistService.setNotifiedChannel("wl-1", "email");

      expect(prisma.waitlistEntry.update).toHaveBeenCalledWith({
        where: { id: "wl-1", status: "notified" },
        data: { notifiedChannel: "email" },
      });
      expect(result).toEqual(updated);
    });

    it("returns null on P2025", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce({ code: "P2025" } as never);
      expect(await waitlistService.setNotifiedChannel("wl-1", "sms")).toBeNull();
    });
  });

  describe("recalculation keeps estimates in step with position", () => {
    it("rewrites estimated_wait_minutes (position x turn time) alongside position", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(
        makeEntry({ status: "seated" }) as never
      );
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        { id: "wl-3", position: 3 },
      ] as never);

      await waitlistService.seat("wl-1");

      const sqlTexts = vi
        .mocked(prisma.$executeRaw)
        .mock.calls.map((call) =>
          Array.isArray(call[0]) ? (call[0] as unknown as string[]).join("?") : String(call[0])
        );
      expect(sqlTexts.some((t) => t.includes("estimated_wait_minutes"))).toBe(true);
    });
  });

  describe("expire", () => {
    it("marks the entry expired without recalculating positions", async () => {
      const expired = makeEntry({ status: "expired" });
      vi.mocked(prisma.waitlistEntry.update).mockResolvedValueOnce(expired as never);

      const result = await waitlistService.expire("wl-1");

      expect(prisma.waitlistEntry.update).toHaveBeenCalledWith({
        where: { id: "wl-1", status: "notified" },
        data: { status: "expired" },
      });
      expect(result).toEqual(expired);
      expect(prisma.waitlistEntry.findMany).not.toHaveBeenCalled();
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it("is a no-op (null) when the entry was already seated or cancelled", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce({ code: "P2025" } as never);

      expect(await waitlistService.expire("wl-seated")).toBeNull();
    });

    it("rethrows non-P2025 errors instead of reporting them as not found", async () => {
      vi.mocked(prisma.waitlistEntry.update).mockRejectedValueOnce(new Error("db down") as never);

      await expect(waitlistService.expire("wl-1")).rejects.toThrow("db down");
    });
  });

  describe("quotes and tables that are free or spoken for (#14359, #14360)", () => {
    const table = {
      id: "t1",
      capacity: 4,
      minCovers: 1,
      maxCovers: null,
      status: "AVAILABLE",
      isActive: true,
    };
    const early = {
      id: "r1",
      tableId: "t1",
      status: "CONFIRMED",
      startTime: new Date(NOW.getTime() - 10 * 60_000),
      endTime: new Date(NOW.getTime() + 80 * 60_000),
    };
    const given = (queue: object[], reservations: object[] = []) => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce(queue as never);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([table] as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce(reservations as never);
    };
    const waitOf = async (queue: ReturnType<typeof makeEntry>[], reservations?: object[]) => {
      given(queue, reservations);
      const shown = await waitlistService.withLiveEstimates(queue as WaitlistEntryData[]);
      vi.useRealTimers();
      return shown.map((e) => [e.id, e.estimatedWaitMinutes]);
    };
    const sat = () =>
      vi
        .mocked(prisma.tableEvent.findMany)
        .mockResolvedValueOnce([
          { tableId: "t1", reservationId: "r1", toStatus: "OCCUPIED", createdAt: NOW },
        ] as never);

    it("quotes no wait for a table whose party has left early", async () => {
      sat();
      const [quote] = await waitOf([makeEntry({ id: "a", partySize: 2, position: 1 })], [early]);
      expect(quote).toEqual(["a", 0]);
    });

    it("quotes the same to a party that joins", async () => {
      sat();
      given([], [early]);
      vi.mocked(prisma.waitlistEntry.create).mockResolvedValueOnce(makeEntry() as never);
      await waitlistService.create({
        venueId: "venue-1",
        partySize: 2,
        guestName: "Ben",
        guestPhone: "+15555550100",
      });
      vi.useRealTimers();
      expect(vi.mocked(prisma.waitlistEntry.create).mock.calls.at(-1)![0].data).toMatchObject({
        position: 1,
        estimatedWaitMinutes: 0,
      });
    });

    it("counts a called party for the table it is about to take", async () => {
      const dee = makeEntry({ id: "dee", partySize: 2, position: 1 });
      const cy = makeEntry({ id: "cy", partySize: 2, position: 1, status: "notified" });
      const shown = await waitOf([dee, cy]);
      expect(shown[0]![0]).toBe("dee");
      expect(shown[0]![1]).toBeGreaterThan(0);
    });

    it("counts on the turn times of the service that is running (#14819)", async () => {
      vi.mocked(runningTurnRules).mockResolvedValueOnce([
        { minPartySize: 1, maxPartySize: 4, durationMinutes: 45 },
      ]);
      const first = makeEntry({ id: "a", partySize: 2, position: 1 });
      const second = makeEntry({ id: "b", partySize: 2, position: 2 });
      expect(await waitOf([first, second])).toEqual([
        ["a", 0],
        ["b", 45],
      ]);
    });

    it("does not count a called party in a new party's position", async () => {
      given([makeEntry({ id: "cy", partySize: 2, position: 1, status: "notified" })]);
      vi.mocked(prisma.waitlistEntry.create).mockResolvedValueOnce(makeEntry() as never);
      await waitlistService.create({
        venueId: "venue-1",
        partySize: 2,
        guestName: "Dee",
        guestPhone: "+15555550100",
      });
      vi.useRealTimers();
      const { data } = vi.mocked(prisma.waitlistEntry.create).mock.calls.at(-1)![0];
      expect(data.position).toBe(1);
      expect(data.estimatedWaitMinutes).toBeGreaterThan(0);
    });
  });

  it("leaves a table staff paused out of the quoted wait (#14412)", async () => {
    const entry = makeEntry();
    vi.mocked(pausedTableIds).mockResolvedValueOnce(new Set(["t1", "t2"]));
    vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
    vi.mocked(prisma.table.findMany).mockResolvedValueOnce(TWO_TABLES as never);
    vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);
    vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([entry] as never);

    const [live] = await waitlistService.withLiveEstimates([entry as unknown as WaitlistEntryData]);

    expect(live?.estimatedWaitMinutes).toBeNull();
  });

  describe("listSeatableNow (#14327)", () => {
    const parties = [
      makeEntry({ id: "six", partySize: 6, position: 1 }),
      makeEntry({ id: "two", partySize: 2, position: 2 }),
    ];
    const twoTop = { id: "t1", capacity: 2, minCovers: 1, maxCovers: null, isActive: true };
    const listed = async (
      tables: object[],
      reservations: object[] = [],
      calledParties: object[] = []
    ) => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValueOnce([
        ...calledParties,
        ...parties,
      ] as never);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce(tables as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce(reservations as never);
      const ids = (await waitlistService.listSeatableNow("venue-1")).map((e) => e.id);
      vi.useRealTimers();
      return ids;
    };

    it("lists only the parties a free table fits, in line order", async () => {
      expect(await listed([{ ...twoTop, status: "AVAILABLE" }])).toEqual(["two"]);
      expect(await listed([{ ...twoTop, capacity: 6, status: "AVAILABLE" }])).toEqual([
        "six",
        "two",
      ]);
    });

    it("counts a table being cleared, but not one in use or about to be", async () => {
      expect(await listed([{ ...twoTop, status: "DIRTY" }])).toEqual(["two"]);
      expect(await listed([{ ...twoTop, status: "OCCUPIED" }])).toEqual([]);
      const soon = {
        tableId: "t1",
        status: "CONFIRMED",
        startTime: new Date(NOW.getTime() + 10 * 60_000),
        endTime: new Date(NOW.getTime() + 100 * 60_000),
      };
      expect(await listed([{ ...twoTop, status: "AVAILABLE" }], [soon])).toEqual([]);
    });

    it("counts a table whose party left before their booking ended, not one still expected", async () => {
      const running = {
        id: "r1",
        tableId: "t1",
        status: "CONFIRMED",
        startTime: new Date(NOW.getTime() - 45 * 60_000),
        endTime: new Date(NOW.getTime() + 45 * 60_000),
      };
      const seated = (event: object) =>
        vi
          .mocked(prisma.tableEvent.findMany)
          .mockResolvedValueOnce([
            { tableId: "t1", toStatus: "OCCUPIED", createdAt: NOW, ...event },
          ] as never);
      for (const status of ["DIRTY", "AVAILABLE"]) {
        seated({ reservationId: "r1" });
        expect(await listed([{ ...twoTop, status }], [running])).toEqual(["two"]);
        // Sat down early, so before the booking began.
        const early = new Date(NOW.getTime() - 50 * 60_000);
        seated({ reservationId: "r1", createdAt: early });
        expect(await listed([{ ...twoTop, status }], [running])).toEqual(["two"]);
        // The party before them sat then; this booking's guests are just late.
        seated({ reservationId: "r0", createdAt: early });
        expect(await listed([{ ...twoTop, status }], [running])).toEqual([]);
      }
      // Other guests sat here meanwhile; that says nothing about this booking's.
      for (const reservationId of ["r0", null]) {
        seated({ reservationId });
        expect(await listed([{ ...twoTop, status: "AVAILABLE" }], [running])).toEqual([]);
      }
      seated({ reservationId: "r1" });
      expect(await listed([{ ...twoTop, status: "OCCUPIED" }], [running])).toEqual([]);
    });

    it("calls nobody for a table staff paused, alone or joined (#14412)", async () => {
      const fourTop = { ...twoTop, capacity: 4, status: "AVAILABLE" };
      vi.mocked(pausedTableIds).mockResolvedValueOnce(new Set(["t1"]));
      expect(await listed([fourTop])).toEqual([]);

      vi.mocked(pausedTableIds).mockResolvedValueOnce(new Set(["t1"]));
      vi.mocked(prisma.tableCombination.findMany).mockResolvedValueOnce([
        { minSeats: 5, maxSeats: 8, members: [{ tableId: "t1" }, { tableId: "t2" }] },
      ] as never);
      expect(await listed([fourTop, { ...fourTop, id: "t2" }])).toEqual(["two"]);
      expect(pausedTableIds).toHaveBeenLastCalledWith("venue-1", NOW);
    });

    it("counts tables that join to fit the party, once all of them are free", async () => {
      const fourTop = { ...twoTop, capacity: 4, status: "AVAILABLE" };
      const joined = () =>
        vi
          .mocked(prisma.tableCombination.findMany)
          .mockResolvedValueOnce([
            { minSeats: 5, maxSeats: 8, members: [{ tableId: "t1" }, { tableId: "t2" }] },
          ] as never);
      joined();
      expect(await listed([fourTop, { ...fourTop, id: "t2" }])).toEqual(["six", "two"]);
      joined();
      expect(await listed([fourTop, { ...fourTop, id: "t2", status: "OCCUPIED" }])).toEqual([
        "two",
      ]);
    });

    it("ignores a combination whose tables were deleted", async () => {
      vi.mocked(prisma.tableCombination.findMany).mockResolvedValueOnce([
        { minSeats: 5, maxSeats: 8, members: [] },
      ] as never);
      expect(await listed([{ ...twoTop, status: "OCCUPIED" }])).toEqual([]);
    });

    describe("tables that called parties are about to take (#14368)", () => {
      const called = (partySize: number) =>
        makeEntry({ id: "called", partySize, position: 1, status: "notified" });
      const free = { ...twoTop, status: "AVAILABLE" };

      it("offers nobody the only free table while a called party is on the way to it", async () => {
        expect(await listed([free], [], [called(2)])).toEqual([]);
      });

      it("offers the table that is left, giving the called party the one that fits it best", async () => {
        const six = { ...free, id: "t2", capacity: 6 };
        expect(await listed([six, free], [], [called(2)])).toEqual(["six", "two"]);
        expect(await listed([six, free], [], [called(6)])).toEqual(["two"]);
      });

      it("keeps every table of a joined set a called party needs", async () => {
        const fourTop = { ...free, capacity: 4 };
        vi.mocked(prisma.tableCombination.findMany).mockResolvedValueOnce([
          { minSeats: 5, maxSeats: 8, members: [{ tableId: "t1" }, { tableId: "t2" }] },
        ] as never);
        expect(await listed([fourTop, { ...fourTop, id: "t2" }], [], [called(6)])).toEqual([]);
      });
    });

    it("lists everyone at a venue with no tables set up", async () => {
      expect(await listed([])).toEqual(["six", "two"]);
    });
  });

  describe("tablesHeldForCalled (#15719)", () => {
    const two = { capacity: 2, minCovers: 1, maxCovers: null, isActive: true, status: "AVAILABLE" };
    const [a, b] = ["a", "b"].map((id) => ({ ...two, id }));
    const four = { ...two, id: "four", capacity: 4 };
    const bookedAt = (tableId: string, minutes: number) => ({
      id: `r-${tableId}`,
      tableId,
      status: "CONFIRMED",
      startTime: new Date(NOW.getTime() + minutes * 60_000),
      endTime: new Date(NOW.getTime() + (minutes + 90) * 60_000),
    });
    const held = async (tables: object[], reservations: object[] = [], partySizes = [4]) => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({ settings: null } as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce(tables as never);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce(reservations as never);
      vi.mocked(prisma.tableCombination.findMany).mockResolvedValueOnce([
        { minSeats: 3, maxSeats: 4, members: [{ tableId: "a" }, { tableId: "b" }] },
      ] as never);
      const called = partySizes.map((partySize, i) => ({ id: `called-${i}`, partySize }));
      return waitlistService.tablesHeldForCalled("venue-1", called, NOW);
    };

    it("holds both joined tables for a called party that fits no single one", async () => {
      expect(await held([a!, b!])).toEqual(["a", "b"]);
      expect(await held([a!, { ...b!, status: "OCCUPIED" }])).toEqual([]);
      expect(prisma.tableCombination.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { venueId: "venue-1", isActive: true } })
      );
    });

    it("holds the pair while one table is cleared, set, or booked much later", async () => {
      for (const status of ["DIRTY", "READY"]) {
        expect(await held([a!, { ...b!, status }])).toEqual(["a", "b"]);
      }
      expect(await held([a!, b!], [bookedAt("b", 360)])).toEqual(["a", "b"]);
      expect(await held([a!, b!], [bookedAt("b", 10)])).toEqual([]);
    });

    it("leaves the pair alone when a single table will do, even one being cleared", async () => {
      expect(await held([a!, b!, { ...four, status: "DIRTY" }])).toEqual(["four"]);
      expect(await held([a!, b!, four], [bookedAt("four", 360)])).toEqual(["four"]);
    });

    it("gives each called party its own tables, first called first", async () => {
      expect(await held([a!, b!, four], [], [4, 3])).toEqual(["four", "a", "b"]);
    });

    it("reads nothing when nobody has been called", async () => {
      vi.mocked(prisma.table.findMany).mockClear();
      expect(await waitlistService.tablesHeldForCalled("venue-1", [], NOW)).toEqual([]);
      expect(prisma.table.findMany).not.toHaveBeenCalled();
    });
  });

  it("tells a leftover from an earlier service day apart (#14326)", async () => {
    const before = new Date(DAY_START.getTime() - 1);
    expect(await waitlistService.isLeftOver(makeEntry({ createdAt: before }) as never)).toBe(true);
    expect(await waitlistService.isLeftOver(makeEntry() as never)).toBe(false);
    expect(
      await waitlistService.isLeftOver(makeEntry({ status: "seated", createdAt: before }) as never)
    ).toBe(false);
  });
});
