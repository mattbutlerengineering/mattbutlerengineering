import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "../generated/prisma/index.js";

const mockTx = {
  table: { count: vi.fn() },
  tableCombination: {
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  tableCombinationMember: {
    deleteMany: vi.fn(),
    createMany: vi.fn(),
  },
};

vi.mock("./database.js", () => ({
  prisma: {
    tableCombination: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      deleteMany: vi.fn(),
    },
    table: {
      count: vi.fn(),
      findUnique: vi.fn(),
    },
    venue: {
      findUnique: vi.fn(),
    },
    reservation: {
      findUnique: vi.fn(),
    },
  },
}));

vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: vi.fn((_prisma: unknown, _venueId: unknown, fn: (tx: unknown) => unknown) =>
    fn(mockTx)
  ),
}));

vi.mock("./table-venue.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    isTableInVenue: vi.fn().mockResolvedValue(true),
    loadTableFit: vi.fn().mockResolvedValue({ capacity: 4, minCovers: 1, maxCovers: 4 }),
  };
});

import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { tableCombinationService } from "./table-combination.js";
import { holdService } from "./hold.js";
import { reservationService } from "./reservation.js";

const NOW = new Date("2026-10-01T12:00:00.000Z");

const ROW = {
  id: "comb-1",
  venueId: "venue-1",
  name: "T1 + T2",
  minSeats: 5,
  maxSeats: 8,
  isActive: true,
  createdAt: NOW,
  updatedAt: NOW,
  members: [{ tableId: "t1" }, { tableId: "t2" }],
};

describe("tableCombinationService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists venue table combinations with member tableIds", async () => {
    vi.mocked(prisma.tableCombination.findMany).mockResolvedValueOnce([ROW] as never);
    const list = await tableCombinationService.list("venue-1");
    expect(list).toEqual([
      {
        id: "comb-1",
        venueId: "venue-1",
        name: "T1 + T2",
        tableIds: ["t1", "t2"],
        minSeats: 5,
        maxSeats: 8,
        isActive: true,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      },
    ]);
  });

  it("rejects fewer than two distinct tableIds on create", async () => {
    const res = await tableCombinationService.create("venue-1", {
      name: "Dup",
      tableIds: ["t1", "t1"],
      minSeats: 2,
      maxSeats: 4,
    });
    expect(res).toEqual({ ok: false, error: "too_few_tables" });
  });

  it("rejects foreign-venue tableIds on create", async () => {
    mockTx.table.count.mockResolvedValueOnce(1);
    const res = await tableCombinationService.create("venue-1", {
      name: "Cross Venue",
      tableIds: ["t1", "foreign-table"],
      minSeats: 5,
      maxSeats: 8,
    });
    expect(res).toEqual({ ok: false, error: "tables_not_found" });
    expect(mockTx.tableCombination.create).not.toHaveBeenCalled();
  });

  it("creates a combination when all tableIds belong to the venue", async () => {
    mockTx.table.count.mockResolvedValueOnce(2);
    mockTx.tableCombination.create.mockResolvedValueOnce(ROW);
    const res = await tableCombinationService.create("venue-1", {
      name: " T1 + T2 ",
      tableIds: ["t2", "t1"],
      minSeats: 5,
      maxSeats: 8,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.combination.tableIds).toEqual(["t1", "t2"]);
    }
  });

  it("maps duplicate combination name unique violations to duplicate_name", async () => {
    mockTx.table.count.mockResolvedValueOnce(2);
    mockTx.tableCombination.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Unique failed", {
        code: "P2002",
        clientVersion: "test",
      })
    );
    const res = await tableCombinationService.create("venue-1", {
      name: "T1 + T2",
      tableIds: ["t1", "t2"],
      minSeats: 5,
      maxSeats: 8,
    });
    expect(res).toEqual({ ok: false, error: "duplicate_name" });
  });

  it("rejects foreign-venue tableIds on update", async () => {
    mockTx.tableCombination.findFirst.mockResolvedValueOnce(ROW);
    mockTx.table.count.mockResolvedValueOnce(1);
    const res = await tableCombinationService.update("venue-1", "comb-1", {
      tableIds: ["t1", "foreign-table"],
    });
    expect(res).toEqual({ ok: false, error: "tables_not_found" });
    expect(mockTx.tableCombinationMember.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes a venue combination and returns false when missing", async () => {
    vi.mocked(prisma.tableCombination.deleteMany).mockResolvedValueOnce({ count: 1 } as never);
    expect(await tableCombinationService.delete("venue-1", "comb-1")).toBe(true);

    vi.mocked(prisma.tableCombination.deleteMany).mockResolvedValueOnce({ count: 0 } as never);
    expect(await tableCombinationService.delete("venue-1", "missing")).toBe(false);
  });

  it("resolves active combinations in one venue transaction within seat bounds and bookable tables", async () => {
    mockTx.tableCombination.findFirst.mockResolvedValueOnce(ROW as never);
    mockTx.table.count.mockResolvedValueOnce(2);
    const resolved = await tableCombinationService.resolveActiveCombination("venue-1", "comb-1", 8);
    expect(resolved).toEqual({
      combinationId: "comb-1",
      name: "T1 + T2",
      tableId: "t1",
      tableIds: ["t1", "t2"],
      minSeats: 5,
      maxSeats: 8,
    });
    expect(inVenueTransaction).toHaveBeenCalledTimes(1);
    expect(prisma.tableCombination.findFirst).not.toHaveBeenCalled();
    expect(prisma.table.count).not.toHaveBeenCalled();

    mockTx.tableCombination.findFirst.mockResolvedValueOnce(ROW as never);
    expect(
      await tableCombinationService.resolveActiveCombination("venue-1", "comb-1", 10)
    ).toBeNull();

    mockTx.tableCombination.findFirst.mockResolvedValueOnce(ROW as never);
    mockTx.table.count.mockResolvedValueOnce(1);
    expect(
      await tableCombinationService.resolveActiveCombination("venue-1", "comb-1", 8)
    ).toBeNull();
  });

  it("rejects foreign-venue combinationId on hold creation, reservation creation, and reservation move", async () => {
    const future = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const dateStr = future.toISOString().slice(0, 10);
    const startIso = `${dateStr}T18:00:00.000Z`;
    const endIso = `${dateStr}T20:00:00.000Z`;

    vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
      id: "venue-1",
      ianaTimezone: "UTC",
      settings: null,
    } as never);
    mockTx.tableCombination.findFirst.mockResolvedValueOnce(null);
    const holdRes = await holdService.create(
      {
        venueId: "venue-1",
        date: dateStr,
        time: startIso,
        partySize: 8,
        combinationId: "foreign-comb",
      },
      "session-1"
    );
    expect(holdRes).toEqual({ success: false, refusal: { kind: "table_not_in_venue" } });

    mockTx.tableCombination.findFirst.mockResolvedValueOnce(null);
    const createRes = await reservationService.createWithConflictCheck({
      venueId: "venue-1",
      tableId: "t1",
      combinationId: "foreign-comb",
      date: dateStr,
      startTime: startIso,
      endTime: endIso,
      partySize: 8,
    });
    expect(createRes).toEqual({ success: false, refusal: { kind: "table_not_in_venue" } });

    vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce({
      id: "res-1",
      venueId: "venue-1",
      tableId: "t1",
      combinationId: null,
      status: "CONFIRMED",
      date: new Date(dateStr),
      startTime: new Date(startIso),
      endTime: new Date(endIso),
      partySize: 8,
      overrideReason: null,
      overrideLimits: [],
    } as never);
    mockTx.tableCombination.findFirst.mockResolvedValueOnce(null);
    const updateRes = await reservationService.updateWithConflictCheck("res-1", {
      combinationId: "foreign-comb",
    });
    expect(updateRes).toEqual({ success: false, refusal: { kind: "table_not_in_venue" } });
  });
});
