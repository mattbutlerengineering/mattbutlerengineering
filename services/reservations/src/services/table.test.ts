import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      table: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
        delete: vi.fn(),
        count: vi.fn(),
      },
      tableCombination: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      reservation: { findFirst: vi.fn(), update: vi.fn() },
      reservationEvent: { create: vi.fn() },
      reservationTimeUpgradeAuthorization: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      tableEvent: { create: vi.fn(), findFirst: vi.fn().mockResolvedValue(null) },
    },
  });
});

import { tableService, TableConcurrentUpdateError } from "./table.js";
import { bookableTableWhere } from "./bookable-tables.js";
import { prisma } from "./database.js";

const NOW = new Date("2026-05-01T12:00:00Z");

function makePrismaTable(overrides: Record<string, unknown> = {}) {
  return {
    id: "table-1",
    name: "Table 1",
    tableNumber: "1",
    capacity: 4,
    minCovers: 1,
    maxCovers: 6,
    location: "Main Floor",
    isActive: true,
    priority: 0,
    status: "AVAILABLE",
    venueId: "venue-1",
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("tableService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("list", () => {
    it("returns paginated tables", async () => {
      const dbTable = makePrismaTable();
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([dbTable] as never);
      vi.mocked(prisma.table.count).mockResolvedValueOnce(1 as never);

      const result = await tableService.list(1, 10);

      expect(result.data).toHaveLength(1);
      const [table] = result.data;
      if (!table) throw new Error("expected a table");
      expect(table.id).toBe("table-1");
      expect(table.createdAt).toBe(NOW.toISOString());
      expect(result.pagination).toEqual({
        page: 1,
        limit: 10,
        total: 1,
        totalPages: 1,
        hasNext: false,
        hasPrev: false,
      });
    });

    it("calculates pagination correctly for multiple pages", async () => {
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.table.count).mockResolvedValueOnce(25 as never);

      const result = await tableService.list(2, 10);

      expect(result.pagination.totalPages).toBe(3);
      expect(result.pagination.hasNext).toBe(true);
      expect(result.pagination.hasPrev).toBe(true);
    });

    it("filters by activeOnly when true", async () => {
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.table.count).mockResolvedValueOnce(0 as never);

      await tableService.list(1, 10, true);

      expect(prisma.table.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { isActive: true } })
      );
    });

    it("does not filter by active when activeOnly is false", async () => {
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.table.count).mockResolvedValueOnce(0 as never);

      await tableService.list(1, 10, false);

      expect(prisma.table.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    });

    it("filters by venueId when provided (#4865)", async () => {
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.table.count).mockResolvedValueOnce(0 as never);

      await tableService.list(1, 10, false, "venue-1");

      expect(prisma.table.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { venueId: "venue-1" } })
      );
      expect(prisma.table.count).toHaveBeenCalledWith({ where: { venueId: "venue-1" } });
    });

    it("activeOnly with a venue lists only bookable tables (#8276)", async () => {
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.table.count).mockResolvedValueOnce(0 as never);

      await tableService.list(1, 10, true, "venue-1");

      expect(prisma.table.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: bookableTableWhere("venue-1") })
      );
    });
  });

  describe("getById", () => {
    it("returns mapped table when found", async () => {
      const dbTable = makePrismaTable();
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(dbTable as never);

      const result = await tableService.getById("table-1");

      expect(result).not.toBeNull();
      expect(result!.id).toBe("table-1");
      expect(result!.status).toBe("AVAILABLE");
      expect(typeof result!.createdAt).toBe("string");
    });

    it("returns null when not found", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(null as never);

      const result = await tableService.getById("nonexistent");

      expect(result).toBeNull();
    });
  });

  describe("listVenueIdsByIds", () => {
    it("resolves N ids with ONE findMany and no findUnique (#6152)", async () => {
      vi.mocked(prisma.table.findMany).mockClear();
      vi.mocked(prisma.table.findUnique).mockClear();
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([{ id: "a", venueId: "v1" }] as never);

      const result = await tableService.listVenueIdsByIds(["a", "b", "a"]);

      expect(result).toEqual([{ id: "a", venueId: "v1" }]);
      expect(prisma.table.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.table.findMany).toHaveBeenCalledWith({
        where: { id: { in: ["a", "b", "a"] } },
        select: { id: true, venueId: true },
      });
      expect(prisma.table.findUnique).not.toHaveBeenCalled();
    });
  });

  describe("create", () => {
    it("creates a table with all fields", async () => {
      const dbTable = makePrismaTable();
      vi.mocked(prisma.table.create).mockResolvedValueOnce(dbTable as never);

      const result = await tableService.create({
        name: "Table 1",
        capacity: 4,
        minCovers: 1,
        maxCovers: 6,
        location: "Main Floor",
        venueId: "venue-1",
      });

      expect(result.name).toBe("Table 1");
      expect(prisma.table.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: "Table 1",
          capacity: 4,
          minCovers: 1,
          maxCovers: 6,
          location: "Main Floor",
          venueId: "venue-1",
        }),
      });
    });

    it("rejects a minCovers above capacity when maxCovers is unset (#unseatable-table)", async () => {
      await expect(
        tableService.create({ name: "Too Small", capacity: 2, minCovers: 4 })
      ).rejects.toMatchObject({ name: "AppError", statusCode: 400 });
      expect(prisma.table.create).not.toHaveBeenCalled();
    });

    it("rejects a minCovers above an explicit maxCovers", async () => {
      await expect(
        tableService.create({ name: "Too Small", capacity: 6, minCovers: 4, maxCovers: 3 })
      ).rejects.toMatchObject({ name: "AppError", statusCode: 400 });
      expect(prisma.table.create).not.toHaveBeenCalled();
    });

    it("allows minCovers equal to the effective max", async () => {
      const dbTable = makePrismaTable({ capacity: 2, minCovers: 2, maxCovers: null });
      vi.mocked(prisma.table.create).mockResolvedValueOnce(dbTable as never);

      await expect(
        tableService.create({ name: "Two-top", capacity: 2, minCovers: 2 })
      ).resolves.toMatchObject({ name: "Table 1" });
    });

    it("uses defaults for optional fields", async () => {
      const dbTable = makePrismaTable({ minCovers: 1, maxCovers: null, location: null });
      vi.mocked(prisma.table.create).mockResolvedValueOnce(dbTable as never);

      await tableService.create({ name: "Bar Seat", capacity: 2 });

      expect(prisma.table.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          minCovers: 1,
          maxCovers: null,
          location: null,
          priority: 0,
          upgradeFeeCents: null,
          minimumSpendCents: null,
        }),
      });
    });

    it("persists optional upgradeFeeCents and minimumSpendCents on create (#12876)", async () => {
      const dbTable = makePrismaTable({ upgradeFeeCents: 2500, minimumSpendCents: 15000 });
      vi.mocked(prisma.table.create).mockResolvedValueOnce(dbTable as never);

      const result = await tableService.create({
        name: "Chef Counter",
        capacity: 4,
        upgradeFeeCents: 2500,
        minimumSpendCents: 15000,
      });

      expect(prisma.table.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          upgradeFeeCents: 2500,
          minimumSpendCents: 15000,
        }),
      });
      expect(result.upgradeFeeCents).toBe(2500);
      expect(result.minimumSpendCents).toBe(15000);
    });
  });

  describe("update", () => {
    it("updates specified fields only", async () => {
      const dbTable = makePrismaTable({ name: "New Name" });
      vi.mocked(prisma.table.update).mockResolvedValueOnce(dbTable as never);

      const result = await tableService.update("table-1", { name: "New Name" });

      expect(result!.name).toBe("New Name");
    });

    it("stores each feature once (#12501)", async () => {
      vi.mocked(prisma.table.update).mockResolvedValueOnce(
        makePrismaTable({ features: ["window"] }) as never
      );

      const result = await tableService.update("table-1", {
        features: ["window", "window"],
      });

      expect(vi.mocked(prisma.table.update).mock.calls[0]![0].data.features).toEqual({
        set: ["window"],
      });
      expect(result!.features).toEqual(["window"]);
    });

    it("updates and clears upgradeFeeCents and minimumSpendCents (#12876)", async () => {
      vi.mocked(prisma.table.update).mockResolvedValueOnce(
        makePrismaTable({ upgradeFeeCents: 3000, minimumSpendCents: 20000 }) as never
      );

      const updated = await tableService.update("table-1", {
        upgradeFeeCents: 3000,
        minimumSpendCents: 20000,
      });

      expect(prisma.table.update).toHaveBeenCalledWith({
        where: { id: "table-1" },
        data: { upgradeFeeCents: 3000, minimumSpendCents: 20000 },
      });
      expect(updated!.upgradeFeeCents).toBe(3000);
      expect(updated!.minimumSpendCents).toBe(20000);

      vi.mocked(prisma.table.update).mockResolvedValueOnce(
        makePrismaTable({ upgradeFeeCents: null, minimumSpendCents: null }) as never
      );

      const cleared = await tableService.update("table-1", {
        upgradeFeeCents: null,
        minimumSpendCents: null,
      });

      expect(prisma.table.update).toHaveBeenLastCalledWith({
        where: { id: "table-1" },
        data: { upgradeFeeCents: null, minimumSpendCents: null },
      });
      expect(cleared!.upgradeFeeCents).toBeNull();
      expect(cleared!.minimumSpendCents).toBeNull();
    });

    it("connects the section when sectionId is a string", async () => {
      vi.mocked(prisma.table.update).mockResolvedValueOnce(makePrismaTable() as never);

      await tableService.update("table-1", { sectionId: "section-1" });

      expect(prisma.table.update).toHaveBeenCalledWith({
        where: { id: "table-1" },
        data: { section: { connect: { id: "section-1" } } },
      });
    });

    it("disconnects the section when sectionId is null", async () => {
      vi.mocked(prisma.table.update).mockResolvedValueOnce(makePrismaTable() as never);

      await tableService.update("table-1", { sectionId: null });

      expect(prisma.table.update).toHaveBeenCalledWith({
        where: { id: "table-1" },
        data: { section: { disconnect: true } },
      });
    });

    it("leaves the section alone when sectionId is absent", async () => {
      vi.mocked(prisma.table.update).mockResolvedValueOnce(makePrismaTable() as never);

      await tableService.update("table-1", { name: "X" });

      expect(prisma.table.update).toHaveBeenCalledWith({
        where: { id: "table-1" },
        data: { name: "X" },
      });
    });

    it("does no extra read when no cover field is supplied", async () => {
      vi.mocked(prisma.table.update).mockResolvedValueOnce(makePrismaTable() as never);

      await tableService.update("table-1", { name: "Renamed", isActive: false });

      expect(prisma.table.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("rejects raising minCovers above the existing effective max", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ capacity: 4, minCovers: 1, maxCovers: null }) as never
      );

      await expect(tableService.update("table-1", { minCovers: 5 })).rejects.toMatchObject({
        name: "AppError",
        statusCode: 400,
      });
      expect(prisma.table.update).not.toHaveBeenCalled();
    });

    it("rejects lowering capacity below the existing minCovers", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ capacity: 6, minCovers: 4, maxCovers: null }) as never
      );

      await expect(tableService.update("table-1", { capacity: 2 })).rejects.toMatchObject({
        name: "AppError",
        statusCode: 400,
      });
      expect(prisma.table.update).not.toHaveBeenCalled();
    });

    it("rejects lowering maxCovers below the existing minCovers", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ capacity: 6, minCovers: 4, maxCovers: 6 }) as never
      );

      await expect(tableService.update("table-1", { maxCovers: 3 })).rejects.toMatchObject({
        statusCode: 400,
      });
    });

    it("allows a cover update that stays consistent, writing guarded on updatedAt", async () => {
      const current = makePrismaTable({ capacity: 4, minCovers: 1, maxCovers: null });
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(current as never);
      vi.mocked(prisma.table.update).mockResolvedValueOnce(
        makePrismaTable({ minCovers: 4 }) as never
      );

      const result = await tableService.update("table-1", { minCovers: 4 });

      expect(result).toMatchObject({ id: "table-1" });
      expect(prisma.table.update).toHaveBeenCalledWith({
        where: { id: "table-1", updatedAt: NOW },
        data: { minCovers: 4 },
      });
      expect(prisma.table.updateMany).not.toHaveBeenCalled();
    });

    it("passes floorPlan relation operations alongside a cover field", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(makePrismaTable() as never);
      vi.mocked(prisma.table.update).mockResolvedValueOnce(makePrismaTable() as never);

      await tableService.update("table-1", { capacity: 6, floorPlanId: "fp-1" });

      expect(prisma.table.update).toHaveBeenCalledWith({
        where: { id: "table-1", updatedAt: NOW },
        data: { capacity: 6, floorPlan: { connect: { id: "fp-1" } } },
      });
    });

    it("disconnects the section alongside a cover field", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(makePrismaTable() as never);
      vi.mocked(prisma.table.update).mockResolvedValueOnce(makePrismaTable() as never);

      await tableService.update("table-1", { minCovers: 2, sectionId: null });

      expect(prisma.table.update).toHaveBeenCalledWith({
        where: { id: "table-1", updatedAt: NOW },
        data: { minCovers: 2, section: { disconnect: true } },
      });
    });

    it("connects the section alongside a cover field", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(makePrismaTable() as never);
      vi.mocked(prisma.table.update).mockResolvedValueOnce(makePrismaTable() as never);

      await tableService.update("table-1", { minCovers: 2, sectionId: "s-1" });

      expect(prisma.table.update).toHaveBeenCalledWith({
        where: { id: "table-1", updatedAt: NOW },
        data: { minCovers: 2, section: { connect: { id: "s-1" } } },
      });
    });

    it("returns null when a cover update targets a missing table", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(null as never);

      await expect(tableService.update("missing", { minCovers: 2 })).resolves.toBeNull();
    });

    it("rejects with 409 when the row changed between read and write", async () => {
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce(makePrismaTable() as never)
        .mockResolvedValueOnce(
          makePrismaTable({ updatedAt: new Date("2026-05-01T12:00:05Z") }) as never
        );
      vi.mocked(prisma.table.update).mockRejectedValueOnce({ code: "P2025" } as never);

      await expect(tableService.update("table-1", { minCovers: 2 })).rejects.toMatchObject({
        name: "AppError",
        statusCode: 409,
      });
    });

    it("returns null (not 409) when P2025 comes from a nonexistent floorPlan or section", async () => {
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce(makePrismaTable() as never)
        .mockResolvedValueOnce(makePrismaTable() as never);
      vi.mocked(prisma.table.update).mockRejectedValueOnce({ code: "P2025" } as never);

      await expect(
        tableService.update("table-1", { capacity: 4, floorPlanId: "missing-plan" })
      ).resolves.toBeNull();
    });

    it("returns null when the row is gone on the P2025 re-read", async () => {
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce(makePrismaTable() as never)
        .mockResolvedValueOnce(null as never);
      vi.mocked(prisma.table.update).mockRejectedValueOnce({ code: "P2025" } as never);

      await expect(tableService.update("table-1", { minCovers: 2 })).resolves.toBeNull();
    });

    it("returns null for P2025 (not found)", async () => {
      vi.mocked(prisma.table.update).mockRejectedValueOnce({ code: "P2025" } as never);

      const result = await tableService.update("missing", { name: "X" });

      expect(result).toBeNull();
    });

    it("re-throws non-P2025 errors", async () => {
      vi.mocked(prisma.table.update).mockRejectedValueOnce(
        new Error("DB connection lost") as never
      );

      await expect(tableService.update("table-1", { name: "X" })).rejects.toThrow(
        "DB connection lost"
      );
    });
  });

  describe("updateStatus", () => {
    describe("a party that leaves before its booking ends (#14357)", () => {
      const seated = {
        id: "res-1",
        venueId: "venue-1",
        tableId: "table-1",
        status: "CONFIRMED",
        date: new Date("2026-05-01T00:00:00Z"),
        startTime: new Date("2026-05-01T11:00:00Z"),
        endTime: new Date("2026-05-01T12:30:00Z"),
        partySize: 2,
        combination: null as unknown,
      };
      const clear = async (
        booking: object | null = seated,
        { to = "DIRTY", from = "OCCUPIED", sat = "res-1" as string | null, othersInUse = 0 } = {}
      ) => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        vi.mocked(prisma.table.findUnique).mockResolvedValue(
          makePrismaTable({ status: from }) as never
        );
        vi.mocked(prisma.table.updateMany).mockResolvedValue({ count: 1 } as never);
        vi.mocked(prisma.table.count).mockResolvedValue(othersInUse as never);
        vi.mocked(prisma.tableEvent.findFirst).mockResolvedValue({ reservationId: sat } as never);
        vi.mocked(prisma.reservation.findFirst).mockResolvedValue(booking as never);
        vi.mocked(prisma.reservation.update).mockResolvedValue({
          ...seated,
          endTime: NOW,
        } as never);
        try {
          await tableService.updateStatus("table-1", to, "user-9");
        } finally {
          vi.useRealTimers();
        }
        return vi.mocked(prisma.reservation.update).mock.calls.map(([args]) => args);
      };

      it("ends the booking when the table is cleared, so the table can be used again", async () => {
        expect(await clear()).toEqual([{ where: { id: "res-1" }, data: { endTime: NOW } }]);
        expect(prisma.reservation.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              id: "res-1",
              venueId: "venue-1",
              status: "CONFIRMED",
              startTime: { lt: NOW },
              endTime: { gt: NOW },
            },
          })
        );
        expect(prisma.reservationEvent.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            reservationId: "res-1",
            kind: "updated",
            actorId: "user-9",
          }),
        });
      });

      it("leaves a booking that is over, not started or not known alone", async () => {
        expect(await clear(null)).toEqual([]);
        expect(await clear(seated, { sat: null })).toEqual([]);
        expect(await clear(seated, { from: "DIRTY", to: "READY" })).toEqual([]);
      });

      it("waits for the last of a joined party's tables", async () => {
        const members = [{ tableId: "table-1" }, { tableId: "table-2" }];
        const joined = { ...seated, combination: { members } };
        expect(await clear(joined, { othersInUse: 1 })).toEqual([]);
        expect(prisma.table.count).toHaveBeenCalledWith({
          where: { id: { in: ["table-2"] }, status: "OCCUPIED" },
        });
        expect(await clear(joined)).toHaveLength(1);
      });
    });

    it("rejects a reservationId from another venue before changing the table", async () => {
      const reservationId = "other-venue-booking";
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(makePrismaTable() as never);
      vi.mocked(prisma.reservation.findFirst).mockResolvedValueOnce(null);
      await expect(
        tableService.updateStatus("table-1", "OCCUPIED", "user-9", null, reservationId)
      ).rejects.toThrow(TableConcurrentUpdateError);
      expect(prisma.reservation.findFirst).toHaveBeenCalledWith({
        where: {
          id: reservationId,
          OR: [
            { tableId: "table-1" },
            { combination: { members: { some: { tableId: "table-1" } } } },
          ],
          venueId: "venue-1",
          status: "CONFIRMED",
        },
        select: { combination: { select: { members: { select: { tableId: true } } } } },
      });
      expect(prisma.table.updateMany).not.toHaveBeenCalled();
      expect(prisma.tableEvent.create).not.toHaveBeenCalled();
    });

    it("allows seating a non-anchor member table of a TableCombination reservation", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ id: "table-2", status: "AVAILABLE" }) as never
      );
      vi.mocked(prisma.reservation.findFirst).mockResolvedValueOnce({ id: "res-combo" } as never);
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ id: "table-2", status: "OCCUPIED" }) as never
      );

      const result = await tableService.updateStatus(
        "table-2",
        "OCCUPIED",
        "user-9",
        null,
        "res-combo"
      );

      expect(result!.status).toBe("OCCUPIED");
      expect(prisma.reservation.findFirst).toHaveBeenCalledWith({
        where: {
          id: "res-combo",
          OR: [
            { tableId: "table-2" },
            { combination: { members: { some: { tableId: "table-2" } } } },
          ],
          venueId: "venue-1",
          status: "CONFIRMED",
        },
        select: { combination: { select: { members: { select: { tableId: true } } } } },
      });
      expect(prisma.tableEvent.create).toHaveBeenCalledTimes(1);
    });
    it("occupies every free table of a joined booking when the party is seated (#14289)", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "AVAILABLE" }) as never
      );
      const members = ["table-1", "table-2", "table-3"].map((tableId) => ({ tableId }));
      vi.mocked(prisma.reservation.findFirst).mockResolvedValueOnce({
        combination: { members },
      } as never);
      // Table 3 is not free, so it is left as it is.
      vi.mocked(prisma.table.updateMany)
        .mockResolvedValueOnce({ count: 1 } as never)
        .mockResolvedValueOnce({ count: 1 } as never)
        .mockResolvedValueOnce({ count: 0 } as never);
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "OCCUPIED" }) as never
      );

      await tableService.updateStatus("table-1", "OCCUPIED", "user-9", null, "res-combo");

      expect(prisma.table.updateMany).toHaveBeenCalledWith({
        where: { id: "table-2", status: "AVAILABLE" },
        data: { status: "OCCUPIED" },
      });
      const seated = vi.mocked(prisma.tableEvent.create).mock.calls.map(([{ data }]) => data);
      expect(seated).toEqual([
        expect.objectContaining({ tableId: "table-1", reservationId: "res-combo" }),
        expect.objectContaining({ tableId: "table-2", reservationId: "res-combo" }),
      ]);
    });

    it("throws TableConcurrentUpdateError when the compare-and-set loses the race", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "AVAILABLE" }) as never
      );
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 0 } as never);

      await expect(tableService.updateStatus("table-1", "OCCUPIED")).rejects.toThrow(
        TableConcurrentUpdateError
      );
      expect(prisma.table.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.table.updateMany).toHaveBeenCalledWith({
        where: { id: "table-1", status: "AVAILABLE" },
        data: { status: "OCCUPIED" },
      });
      expect(prisma.table.update).not.toHaveBeenCalled();
    });

    it("transitions AVAILABLE to OCCUPIED", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "AVAILABLE" }) as never
      );
      const dbTable = makePrismaTable({ status: "OCCUPIED" });
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(dbTable as never);

      const result = await tableService.updateStatus("table-1", "OCCUPIED");

      expect(result!.status).toBe("OCCUPIED");
      expect(prisma.table.updateMany).toHaveBeenCalledWith({
        where: { id: "table-1", status: "AVAILABLE" },
        data: { status: "OCCUPIED" },
      });
    });

    it("records one table event in the same transaction as a successful change", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "AVAILABLE" }) as never
      );
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "OCCUPIED" }) as never
      );

      await tableService.updateStatus("table-1", "OCCUPIED", "user-9");

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.tableEvent.create).toHaveBeenCalledTimes(1);
      expect(prisma.tableEvent.create).toHaveBeenCalledWith({
        data: {
          tableId: "table-1",
          venueId: "venue-1",
          fromStatus: "AVAILABLE",
          toStatus: "OCCUPIED",
          actorType: "staff",
          actorId: "user-9",
          reservationId: null,
        },
      });
    });

    it("stamps acted_via 'agent' on the table event when the agent made the change", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "AVAILABLE" }) as never
      );
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "OCCUPIED" }) as never
      );

      await tableService.updateStatus("table-1", "OCCUPIED", "user-9", "agent");

      expect(prisma.tableEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ actorId: "user-9", actedVia: "agent" }),
      });
    });

    it("records a system actor when no user is threaded", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "OCCUPIED" }) as never
      );
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "DIRTY" }) as never
      );

      await tableService.updateStatus("table-1", "DIRTY");

      expect(vi.mocked(prisma.tableEvent.create).mock.calls[0]![0].data).toMatchObject({
        actorType: "system",
        actorId: null,
      });
    });

    it("writes no event when the compare-and-set loses the race", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "AVAILABLE" }) as never
      );
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 0 } as never);

      await expect(tableService.updateStatus("table-1", "OCCUPIED")).rejects.toThrow(
        TableConcurrentUpdateError
      );
      expect(prisma.tableEvent.create).not.toHaveBeenCalled();
    });

    it("transitions OCCUPIED to DIRTY", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "OCCUPIED" }) as never
      );
      const dbTable = makePrismaTable({ status: "DIRTY" });
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(dbTable as never);

      const result = await tableService.updateStatus("table-1", "DIRTY");

      expect(result!.status).toBe("DIRTY");
    });

    it("transitions DIRTY to READY", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "DIRTY" }) as never
      );
      const dbTable = makePrismaTable({ status: "READY" });
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(dbTable as never);

      const result = await tableService.updateStatus("table-1", "READY");

      expect(result!.status).toBe("READY");
    });

    it("transitions READY to AVAILABLE", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "READY" }) as never
      );
      const dbTable = makePrismaTable({ status: "AVAILABLE" });
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(dbTable as never);

      const result = await tableService.updateStatus("table-1", "AVAILABLE");

      expect(result!.status).toBe("AVAILABLE");
    });

    it("returns null for invalid status string", async () => {
      const result = await tableService.updateStatus("table-1", "BROKEN");

      expect(result).toBeNull();
      expect(prisma.table.updateMany).not.toHaveBeenCalled();
    });

    it("returns null when table not found on lookup", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(null as never);

      const result = await tableService.updateStatus("missing", "OCCUPIED");

      expect(result).toBeNull();
      expect(prisma.table.updateMany).not.toHaveBeenCalled();
    });

    it("returns null when the table is deleted between the CAS and the re-read", async () => {
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce(makePrismaTable({ status: "AVAILABLE" }) as never)
        .mockResolvedValueOnce(null as never);
      vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 1 } as never);

      const result = await tableService.updateStatus("missing", "OCCUPIED");

      expect(result).toBeNull();
    });

    it("throws TableTransitionError for invalid transition AVAILABLE -> DIRTY", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "AVAILABLE" }) as never
      );

      const { TableTransitionError } = await import("./table-state-machine.js");
      await expect(tableService.updateStatus("table-1", "DIRTY")).rejects.toThrow(
        TableTransitionError
      );
      expect(prisma.table.updateMany).not.toHaveBeenCalled();
    });

    it("throws TableTransitionError for invalid transition OCCUPIED -> AVAILABLE (backward)", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
        makePrismaTable({ status: "OCCUPIED" }) as never
      );

      const { TableTransitionError } = await import("./table-state-machine.js");
      await expect(tableService.updateStatus("table-1", "AVAILABLE")).rejects.toThrow(
        TableTransitionError
      );
    });

    it("accepts all four valid sequential statuses", async () => {
      const transitions = [
        { current: "AVAILABLE", next: "OCCUPIED" },
        { current: "OCCUPIED", next: "DIRTY" },
        { current: "DIRTY", next: "READY" },
        { current: "READY", next: "AVAILABLE" },
      ] as const;

      for (const { current, next } of transitions) {
        vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
          makePrismaTable({ status: current }) as never
        );
        vi.mocked(prisma.table.updateMany).mockResolvedValueOnce({ count: 1 } as never);
        vi.mocked(prisma.table.findUnique).mockResolvedValueOnce(
          makePrismaTable({ status: next }) as never
        );
        const result = await tableService.updateStatus("table-1", next);
        expect(result).not.toBeNull();
      }
    });
  });

  describe("delete", () => {
    it("returns true on success", async () => {
      vi.mocked(prisma.table.delete).mockResolvedValueOnce(undefined as never);

      const result = await tableService.delete("table-1");

      expect(result).toBe(true);
    });

    it("returns false for P2025 (not found)", async () => {
      vi.mocked(prisma.table.delete).mockRejectedValueOnce({ code: "P2025" } as never);

      const result = await tableService.delete("missing");

      expect(result).toBe(false);
    });

    it("re-throws non-P2025 errors", async () => {
      vi.mocked(prisma.table.delete).mockRejectedValueOnce(new Error("FK constraint") as never);

      await expect(tableService.delete("table-1")).rejects.toThrow("FK constraint");
    });

    it("deactivates containing table combinations and deletes the table inside one transaction", async () => {
      vi.mocked(prisma.tableCombination.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      vi.mocked(prisma.table.delete).mockResolvedValueOnce(undefined as never);

      const result = await tableService.delete("table-1");

      expect(result).toBe(true);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.tableCombination.updateMany).toHaveBeenCalledWith({
        where: { members: { some: { tableId: "table-1" } } },
        data: { isActive: false },
      });
      expect(
        vi.mocked(prisma.tableCombination.updateMany).mock.invocationCallOrder[0]!
      ).toBeLessThan(vi.mocked(prisma.table.delete).mock.invocationCallOrder[0]!);
    });

    it("runs combination deactivation on the transaction client so delete failures roll it back", async () => {
      const txDeactivate = vi.fn().mockResolvedValue({ count: 1 });
      const txDelete = vi.fn().mockRejectedValue(new Error("FK constraint"));
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: unknown) => Promise<unknown>
      ) =>
        fn({
          $executeRaw: vi.fn().mockResolvedValue(0),
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          tableCombination: { updateMany: txDeactivate },
          table: { delete: txDelete },
        })) as never);

      await expect(tableService.delete("table-1")).rejects.toThrow("FK constraint");
      expect(txDeactivate).toHaveBeenCalledWith({
        where: { members: { some: { tableId: "table-1" } } },
        data: { isActive: false },
      });
      expect(txDelete).toHaveBeenCalledWith({ where: { id: "table-1" } });
      expect(prisma.tableCombination.updateMany).not.toHaveBeenCalled();
    });

    it("rejects with 409 when deleting a member table of a combination with upcoming bookings", async () => {
      const txDeactivate = vi.fn().mockResolvedValue({ count: 1 });
      const txDelete = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: unknown) => Promise<unknown>
      ) =>
        fn({
          $executeRaw: vi.fn().mockResolvedValue(0),
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          reservation: { findFirst: vi.fn().mockResolvedValue({ id: "res-combo-1" }) },
          reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
          tableCombination: { updateMany: txDeactivate },
          table: { delete: txDelete },
        })) as never);

      await expect(tableService.delete("table-2")).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringMatching(/cancel those reservations/i),
      });
      expect(txDeactivate).not.toHaveBeenCalled();
      expect(txDelete).not.toHaveBeenCalled();
    });
  });
});
