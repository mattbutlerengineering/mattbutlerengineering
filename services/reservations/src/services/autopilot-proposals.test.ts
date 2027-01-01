import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      table: { findMany: vi.fn() },
      reservation: { findMany: vi.fn() },
      waitlistEntry: { findMany: vi.fn() },
      reservationEvent: { findMany: vi.fn() },
      tableEvent: { findMany: vi.fn(async () => []) },
      tableCombination: { findMany: vi.fn() },
    },
  });
});

vi.mock("./availability-config-v2.js", () => ({ loadConfigStateV2: vi.fn() }));
vi.mock("./current-service-day.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  serviceDayStart: vi.fn(async () => new Date("2026-06-18T07:00:00Z")),
}));
vi.mock("./paused-tables.js", () => ({ pausedTableIds: vi.fn(async () => new Set()) }));
vi.mock("@mbe/availability", () => ({
  currentServiceDateV2: vi.fn(),
  expandSectionBlocks: vi.fn((blocks: unknown[]) => blocks),
}));

import { currentServiceDateV2 } from "@mbe/availability";
import { loadConfigStateV2 } from "./availability-config-v2.js";
import { autopilotProposalsService } from "./autopilot-proposals.js";
import { prisma } from "./database.js";
import { pausedTableIds } from "./paused-tables.js";

const NOW = new Date("2026-06-19T01:00:00Z");

const table = (id: string, name: string, capacity: number) => ({
  id,
  name,
  capacity,
  minCovers: 1,
  maxCovers: null,
  isActive: true,
  status: "AVAILABLE" as const,
});

describe("autopilotProposalsService.getProposals", () => {
  beforeEach(() => {
    vi.mocked(prisma.table.findMany).mockResolvedValue([
      table("t2", "Two-top", 2),
      table("t6", "Booth", 6),
    ] as never);
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([
      {
        id: "r1",
        status: "CONFIRMED",
        tableId: "t6",
        partySize: 2,
        startTime: new Date("2026-06-19T02:00:00Z"),
        endTime: new Date("2026-06-19T03:30:00Z"),
        guestName: "Ana",
      },
    ] as never);
    vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValue([
      {
        id: "w1",
        status: "waiting",
        partySize: 5,
        guestName: "Kim",
        createdAt: new Date("2026-06-19T00:30:00Z"),
      },
    ] as never);
    vi.mocked(prisma.reservationEvent.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.tableCombination.findMany).mockResolvedValue([] as never);
  });

  it("proposes moving a small booked party off the big table for a waiting party", async () => {
    const result = await autopilotProposalsService.getProposals({
      venueId: "v1",
      date: "2026-06-19",
      now: NOW,
    });

    expect(result.date).toBe("2026-06-19");
    expect(result.moves).toHaveLength(1);
    expect(result.moves[0]).toMatchObject({
      kind: "reseat",
      partyLabel: "Ana",
      reservationId: "r1",
      waitlistEntryId: null,
      partySize: 2,
      fromTableId: "t6",
      fromTableName: "Booth",
      toTableId: "t2",
      toTableName: "Two-top",
      startTime: "2026-06-19T02:00:00.000Z",
      endTime: "2026-06-19T03:30:00.000Z",
    });
    expect(result.moves[0]?.reason).toContain("Kim");
  });

  it("reads parties the host stand marked arrived from the reservation history", async () => {
    await autopilotProposalsService.getProposals({ venueId: "v1", date: "2026-06-19", now: NOW });

    expect(prisma.reservationEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ venueId: "v1", kind: "guest_signal" }),
      })
    );
  });

  it("offers no waiting party a table staff paused, nor moves a booking onto one (#14412)", async () => {
    const proposals = () =>
      autopilotProposalsService.getProposals({ venueId: "v1", date: "2026-06-19", now: NOW });

    vi.mocked(pausedTableIds).mockResolvedValueOnce(new Set(["t2"]));
    expect((await proposals()).moves).toEqual([]);

    vi.mocked(prisma.reservation.findMany).mockResolvedValue([] as never);
    expect((await proposals()).moves).toHaveLength(1);
    vi.mocked(pausedTableIds).mockResolvedValueOnce(new Set(["t6"]));
    expect((await proposals()).moves).toEqual([]);
    expect(pausedTableIds).toHaveBeenLastCalledWith("v1", NOW);
  });

  it("returns no moves when nobody is waiting", async () => {
    vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValue([] as never);
    const result = await autopilotProposalsService.getProposals({
      venueId: "v1",
      date: "2026-06-19",
      now: NOW,
    });
    expect(result.moves).toEqual([]);
  });

  it("sends null, not an invented label, for a booking with no guest name", async () => {
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([
      {
        id: "r1",
        status: "CONFIRMED",
        tableId: "t6",
        partySize: 2,
        startTime: new Date("2026-06-19T02:00:00Z"),
        endTime: new Date("2026-06-19T03:30:00Z"),
        guestName: null,
      },
    ] as never);
    const result = await autopilotProposalsService.getProposals({
      venueId: "v1",
      date: "2026-06-19",
      now: NOW,
    });
    expect(result.moves[0]).toMatchObject({ kind: "reseat", partyLabel: null });
  });

  describe("service date", () => {
    it("uses the date it is given, without reading the venue's hours", async () => {
      await autopilotProposalsService.getProposals({ venueId: "v1", date: "2026-06-19", now: NOW });
      expect(loadConfigStateV2).not.toHaveBeenCalled();
      expect(prisma.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { venueId: "v1", date: new Date("2026-06-19T00:00:00.000Z") },
        })
      );
    });

    it("defaults to the service date, still Friday after midnight, not the calendar day", async () => {
      // 08:00Z on Jun 20 is 01:00 Saturday in Los Angeles; Friday's service is still open.
      const afterMidnight = new Date("2026-06-20T08:00:00Z");
      const sectionMembership = new Map<string, string[]>();
      vi.mocked(loadConfigStateV2).mockResolvedValue({
        timezone: "America/Los_Angeles",
        effective: { weeklySchedules: [], availabilityBlocks: [] },
        sectionMembership,
      } as never);
      vi.mocked(currentServiceDateV2).mockReturnValue("2026-06-19");

      const result = await autopilotProposalsService.getProposals({
        venueId: "v1",
        now: afterMidnight,
      });

      expect(currentServiceDateV2).toHaveBeenCalledWith(
        {
          timezone: "America/Los_Angeles",
          config: { weeklySchedules: [], availabilityBlocks: [] },
          sectionMembership,
        },
        afterMidnight
      );
      expect(result.date).toBe("2026-06-19");
      expect(prisma.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { venueId: "v1", date: new Date("2026-06-19T00:00:00.000Z") },
        })
      );
    });
  });

  it("leaves out parties left on the list from an earlier service day (#14326)", async () => {
    await autopilotProposalsService.getProposals({ venueId: "v1", date: "2026-06-19", now: NOW });
    expect(prisma.waitlistEntry.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ createdAt: { gte: new Date("2026-06-18T07:00:00Z") } }),
      })
    );
  });

  it("reads the line in order, so the first party called gets the first table held", async () => {
    await autopilotProposalsService.getProposals({ venueId: "v1", date: "2026-06-19", now: NOW });
    expect(prisma.waitlistEntry.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ orderBy: [{ position: "asc" }, { createdAt: "asc" }] })
    );
  });

  it("proposes seating a waiting party at a free table, placed from now", async () => {
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([] as never);
    const result = await autopilotProposalsService.getProposals({
      venueId: "v1",
      date: "2026-06-19",
      now: NOW,
    });
    expect(result.moves[0]).toMatchObject({
      kind: "waitlist_offer",
      partyLabel: "Kim",
      reservationId: null,
      waitlistEntryId: "w1",
      fromTableId: null,
      toTableId: "t6",
      startTime: NOW.toISOString(),
    });
  });

  it("does not propose seating a waiting party on a secondary member table of a combination booking", async () => {
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([
      {
        id: "r-combo",
        status: "CONFIRMED",
        tableId: "t2",
        partySize: 6,
        startTime: new Date("2026-06-19T02:00:00Z"),
        endTime: new Date("2026-06-19T03:30:00Z"),
        guestName: "Group",
        combination: { members: [{ tableId: "t2" }, { tableId: "t6" }] },
      },
    ] as never);

    const result = await autopilotProposalsService.getProposals({
      venueId: "v1",
      date: "2026-06-19",
      now: NOW,
    });

    expect(result.moves).toEqual([]);
    expect(prisma.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          combination: { select: { members: { select: { tableId: true } } } },
        }),
      })
    );
  });

  it("holds free joining tables for a called 4-top so a waiting 2-top is not offered one (#15713)", async () => {
    vi.mocked(prisma.table.findMany).mockResolvedValue([
      table("tA", "A", 2),
      table("tB", "B", 2),
    ] as never);
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.waitlistEntry.findMany).mockResolvedValue([
      {
        id: "w-called",
        status: "notified",
        partySize: 4,
        guestName: "Alice",
        createdAt: new Date("2026-06-19T00:20:00Z"),
      },
      {
        id: "w-wait",
        status: "waiting",
        partySize: 2,
        guestName: "Bob",
        createdAt: new Date("2026-06-19T00:40:00Z"),
      },
    ] as never);
    vi.mocked(prisma.tableCombination.findMany).mockResolvedValue([
      {
        minSeats: 3,
        maxSeats: 4,
        members: [{ tableId: "tA" }, { tableId: "tB" }],
      },
    ] as never);

    const result = await autopilotProposalsService.getProposals({
      venueId: "v1",
      date: "2026-06-19",
      now: NOW,
    });

    expect(result.moves).toEqual([]);
    expect(prisma.tableCombination.findMany).toHaveBeenCalledWith({
      where: { venueId: "v1", isActive: true },
      select: { minSeats: true, maxSeats: true, members: { select: { tableId: true } } },
    });
  });
});
