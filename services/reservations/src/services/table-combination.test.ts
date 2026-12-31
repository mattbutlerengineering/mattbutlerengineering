import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "../generated/prisma/index.js";

const mockTx = {
  $queryRaw: vi.fn().mockResolvedValue([{ id: "comb-1" }]),
  table: { count: vi.fn() },
  tableCombination: {
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  },
  tableCombinationMember: {
    deleteMany: vi.fn(),
    createMany: vi.fn(),
  },
  reservation: { findFirst: vi.fn() },
  reservationHold: { findFirst: vi.fn() },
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
import { availabilityService } from "./availability.js";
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
    mockTx.reservation.findFirst.mockReset().mockResolvedValue(null);
    mockTx.reservationHold.findFirst.mockReset().mockResolvedValue(null);
    mockTx.table.count.mockReset();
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
    mockTx.table.count.mockResolvedValue(2);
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
    mockTx.table.count.mockResolvedValue(2);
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
    mockTx.$queryRaw.mockResolvedValueOnce([{ id: "comb-1" }]);
    mockTx.tableCombination.findFirst.mockResolvedValueOnce(ROW);
    mockTx.table.count.mockResolvedValueOnce(1);
    const res = await tableCombinationService.update("venue-1", "comb-1", {
      tableIds: ["t1", "foreign-table"],
    });
    expect(res).toEqual({ ok: false, error: "tables_not_found" });
    expect(mockTx.tableCombinationMember.deleteMany).not.toHaveBeenCalled();
  });

  it("locks the table combination row FOR UPDATE before reading or mutating on update (#13468)", async () => {
    const callOrder: string[] = [];
    mockTx.$queryRaw.mockImplementationOnce(async () => {
      callOrder.push("lock");
      return [{ id: "comb-1" }];
    });
    mockTx.tableCombination.findFirst.mockImplementationOnce(async () => {
      callOrder.push("findFirst");
      return ROW;
    });
    mockTx.table.count.mockResolvedValueOnce(2);
    mockTx.tableCombinationMember.deleteMany.mockImplementationOnce(async () => {
      callOrder.push("deleteMany");
      return { count: 2 };
    });
    mockTx.tableCombinationMember.createMany.mockImplementationOnce(async () => {
      callOrder.push("createMany");
      return { count: 2 };
    });
    mockTx.tableCombination.update.mockImplementationOnce(async () => {
      callOrder.push("update");
      return { ...ROW, members: [{ tableId: "t1" }, { tableId: "t3" }] };
    });

    const res = await tableCombinationService.update("venue-1", "comb-1", {
      tableIds: ["t3", "t1"],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.combination.tableIds).toEqual(["t1", "t3"]);
    }
    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);
    const [sqlStrings, ...values] = mockTx.$queryRaw.mock.calls[0]!;
    expect(sqlStrings.join("?")).toContain('"table_combinations"');
    expect(sqlStrings.join("?")).toContain("FOR UPDATE");
    expect(values).toEqual(["comb-1", "venue-1"]);
    expect(callOrder).toEqual(["lock", "findFirst", "deleteMany", "createMany", "update"]);
  });

  it("returns not_found immediately when the row lock finds no matching combination", async () => {
    mockTx.$queryRaw.mockResolvedValueOnce([]);
    const res = await tableCombinationService.update("venue-1", "missing", {
      tableIds: ["t1", "t2"],
    });
    expect(res).toEqual({ ok: false, error: "not_found" });
    expect(mockTx.tableCombination.findFirst).not.toHaveBeenCalled();
    expect(mockTx.table.count).not.toHaveBeenCalled();
    expect(mockTx.tableCombinationMember.deleteMany).not.toHaveBeenCalled();
    expect(mockTx.tableCombination.update).not.toHaveBeenCalled();
  });

  it("deletes a venue combination under a row lock and returns not_found when missing", async () => {
    mockTx.$queryRaw.mockResolvedValueOnce([{ id: "comb-1" }]);
    mockTx.tableCombination.deleteMany.mockResolvedValueOnce({ count: 1 });
    expect(await tableCombinationService.delete("venue-1", "comb-1")).toEqual({ ok: true });

    mockTx.$queryRaw.mockResolvedValueOnce([]);
    expect(await tableCombinationService.delete("venue-1", "missing")).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  describe("upcoming booking guard", () => {
    const blocked = { ok: false, error: "has_upcoming_bookings" };

    it.each([
      ["a future reservation", "reservation"],
      ["a live hold", "reservationHold"],
    ] as const)("refuses to delete a combination with %s", async (_label, model) => {
      mockTx.$queryRaw.mockResolvedValueOnce([{ id: "comb-1" }]);
      mockTx[model].findFirst.mockResolvedValue({ id: "booking-1" });

      expect(await tableCombinationService.delete("venue-1", "comb-1")).toEqual(blocked);
      expect(mockTx.tableCombination.deleteMany).not.toHaveBeenCalled();
    });

    it("deletes when nothing upcoming holds it, asking only about live bookings", async () => {
      vi.useFakeTimers({ now: NOW });
      try {
        mockTx.$queryRaw.mockResolvedValueOnce([{ id: "comb-1" }]);
        mockTx.tableCombination.deleteMany.mockResolvedValueOnce({ count: 1 });

        expect(await tableCombinationService.delete("venue-1", "comb-1")).toEqual({ ok: true });
      } finally {
        vi.useRealTimers();
      }

      expect(mockTx.reservation.findFirst).toHaveBeenCalledWith({
        where: {
          venueId: "venue-1",
          combinationId: "comb-1",
          status: { notIn: ["CANCELLED", "NO_SHOW", "COMPLETED"] },
          endTime: { gt: NOW },
        },
        select: { id: true },
      });
      expect(mockTx.reservationHold.findFirst).toHaveBeenCalledWith({
        where: { venueId: "venue-1", combinationId: "comb-1", expiresAt: { gt: NOW } },
        select: { id: true },
      });
    });

    it.each([
      ["changing its tables", { tableIds: ["t1", "t3"] }],
      ["narrowing its seats", { maxSeats: 6 }],
      ["deactivating it", { isActive: false }],
    ])("refuses %s while a booking is upcoming", async (_label, patch) => {
      mockTx.tableCombination.findFirst.mockResolvedValueOnce(ROW);
      mockTx.reservation.findFirst.mockResolvedValue({ id: "res-1" });

      expect(await tableCombinationService.update("venue-1", "comb-1", patch)).toEqual(blocked);
      expect(mockTx.tableCombinationMember.deleteMany).not.toHaveBeenCalled();
      expect(mockTx.tableCombination.update).not.toHaveBeenCalled();
    });
  });

  describe("creating a set with a switched-off table (#15379)", () => {
    const request = { name: "T1 + T2", tableIds: ["t1", "t2"], minSeats: 5, maxSeats: 8 };

    it("is refused when the set would be active", async () => {
      mockTx.table.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
      expect(await tableCombinationService.create("venue-1", request)).toEqual({
        ok: false,
        error: "new_tables_unavailable",
      });
      expect(mockTx.tableCombination.create).not.toHaveBeenCalled();
    });

    it("is allowed when the set is saved switched off", async () => {
      mockTx.table.count.mockResolvedValueOnce(2);
      mockTx.tableCombination.create.mockResolvedValueOnce({ ...ROW, isActive: false });
      const res = await tableCombinationService.create("venue-1", { ...request, isActive: false });
      expect(res.ok).toBe(true);
    });
  });

  describe("switching a set back on (#14434)", () => {
    it.each([
      ["a deleted table", [{ tableId: "t1" }], 1],
      ["a table off the active plan", ROW.members, 1],
    ])("is refused with %s", async (_label, members, bookable) => {
      mockTx.tableCombination.findFirst.mockResolvedValueOnce({ ...ROW, isActive: false, members });
      mockTx.table.count.mockResolvedValueOnce(bookable);
      expect(await tableCombinationService.update("venue-1", "comb-1", { isActive: true })).toEqual(
        { ok: false, error: "tables_unavailable" }
      );
      expect(mockTx.tableCombination.update).not.toHaveBeenCalled();
    });

    it("works while every table can be booked", async () => {
      mockTx.tableCombination.findFirst.mockResolvedValueOnce({ ...ROW, isActive: false });
      mockTx.table.count.mockResolvedValueOnce(2);
      mockTx.tableCombination.update.mockResolvedValueOnce(ROW);
      const result = await tableCombinationService.update("venue-1", "comb-1", { isActive: true });
      expect(result.ok).toBe(true);
    });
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

  it("rejects foreign-venue combinationId on hold creation, reservation creation, reservation move, and walk-in", async () => {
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
    vi.spyOn(availabilityService, "turnMinutes").mockResolvedValueOnce(90);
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

    mockTx.tableCombination.findFirst.mockResolvedValueOnce(null);
    const walkInRes = await reservationService.createWalkIn({
      venueId: "venue-1",
      tableId: "t1",
      combinationId: "foreign-comb",
      partySize: 8,
    });
    expect(walkInRes).toEqual({ success: false, refusal: { kind: "table_not_in_venue" } });
  });
});
