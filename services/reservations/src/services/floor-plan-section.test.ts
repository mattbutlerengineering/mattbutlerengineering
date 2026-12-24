import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  const delegate = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
    count: vi.fn(),
  });
  return createMockDatabaseService({
    prisma: {
      floorPlan: delegate(),
      floorPlanSection: delegate(),
      table: delegate(),
      $transaction: vi.fn(),
    },
  });
});

vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));

const { materialise } = vi.hoisted(() => ({ materialise: vi.fn() }));
vi.mock("./section-closure-materialise.js", () => ({
  materialiseSectionBlocks: materialise,
}));

import { floorPlanSectionService } from "./floor-plan-section.js";
import { prisma } from "./database.js";

type Delegate = Record<
  "findMany" | "findFirst" | "create" | "updateMany" | "deleteMany" | "count",
  Mock
>;
const db = prisma as unknown as {
  floorPlan: Delegate;
  floorPlanSection: Delegate;
  table: Delegate;
  $transaction: Mock;
};

const now = new Date("2026-10-22T00:00:00.000Z");
const row = {
  id: "s1",
  venueId: "v1",
  floorPlanId: "f1",
  name: "Patio",
  color: "#3366cc",
  displayOrder: 0,
  createdAt: now,
  updatedAt: now,
};

function whereOf(mock: Mock, call = 0): unknown {
  return (mock.mock.calls[call]?.[0] as { where: unknown }).where;
}

beforeEach(() => {
  vi.clearAllMocks();
});

const ACTOR = { actorId: "mgr-1", actorName: "Mia" };

/** Every bound value of a tagged-template `$executeRaw` call, nested `Prisma.join`s included. */
function boundValues(call: unknown[]): unknown[] {
  const walk = (v: unknown): unknown[] =>
    v && typeof v === "object" && Array.isArray((v as { values?: unknown }).values)
      ? (v as { values: unknown[] }).values.flatMap(walk)
      : [v];
  return call.slice(1).flatMap(walk);
}

describe("floorPlanSectionService", () => {
  it("lists a venue's sections in display order, optionally for one floor plan", async () => {
    db.floorPlanSection.findMany.mockResolvedValue([row]);
    const result = await floorPlanSectionService.list("v1", "f1");
    expect(whereOf(db.floorPlanSection.findMany)).toEqual({ venueId: "v1", floorPlanId: "f1" });
    expect(result[0]).toMatchObject({ id: "s1", createdAt: now.toISOString() });

    await floorPlanSectionService.list("v1");
    expect(whereOf(db.floorPlanSection.findMany, 1)).toEqual({ venueId: "v1" });
  });

  it("creates only under a floor plan of the same venue", async () => {
    db.floorPlan.findFirst.mockResolvedValue(null);
    expect(
      await floorPlanSectionService.create("v1", { floorPlanId: "other", name: "Patio" })
    ).toBeNull();
    expect(whereOf(db.floorPlan.findFirst)).toEqual({ id: "other", venueId: "v1" });
    expect(db.floorPlanSection.create).not.toHaveBeenCalled();

    db.floorPlan.findFirst.mockResolvedValue({ id: "f1" });
    db.floorPlanSection.create.mockResolvedValue(row);
    expect(
      await floorPlanSectionService.create("v1", { floorPlanId: "f1", name: "Patio" })
    ).toMatchObject({ id: "s1" });
  });

  it("strips mass-assignment keys from every write body", async () => {
    db.floorPlan.findFirst.mockResolvedValue({ id: "f1" });
    db.floorPlanSection.create.mockResolvedValue(row);
    await floorPlanSectionService.create("v1", {
      floorPlanId: "f1",
      name: "Patio",
      id: "evil",
      venueId: "evil",
    } as never);
    expect(db.floorPlanSection.create.mock.calls[0]?.[0]).toEqual({
      data: { floorPlanId: "f1", name: "Patio", venueId: "v1" },
    });

    db.floorPlanSection.updateMany.mockResolvedValue({ count: 1 });
    db.floorPlanSection.findFirst.mockResolvedValue(row);
    await floorPlanSectionService.update("v1", "s1", {
      name: "Bar",
      id: "evil",
      venueId: "evil",
      floorPlanId: "evil",
    } as never);
    expect(db.floorPlanSection.updateMany.mock.calls[0]?.[0]).toEqual({
      where: { id: "s1", venueId: "v1" },
      data: { name: "Bar" },
    });
  });

  it("returns null/false for a section of another venue", async () => {
    db.floorPlanSection.updateMany.mockResolvedValue({ count: 0 });
    expect(await floorPlanSectionService.update("v1", "s9", { name: "x" })).toBeNull();

    const tx = { floorPlanSection: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn() } };
    db.$transaction.mockImplementationOnce(async (fn: (tx: unknown) => unknown) => fn(tx));
    expect(await floorPlanSectionService.delete("v1", "s9", ACTOR)).toBe(false);
    expect(tx.floorPlanSection.count).toHaveBeenCalledWith({ where: { id: "s9", venueId: "v1" } });
    expect(tx.floorPlanSection.deleteMany).not.toHaveBeenCalled();
    expect(materialise).not.toHaveBeenCalled();
  });

  it("materialises live section closures, then deletes the section, in one transaction", async () => {
    const order: string[] = [];
    materialise.mockImplementation(async () => void order.push("materialise"));
    const tx = {
      floorPlanSection: {
        count: vi.fn().mockResolvedValue(1),
        deleteMany: vi.fn(async () => {
          order.push("delete");
          return { count: 1 };
        }),
      },
    };
    db.$transaction.mockImplementationOnce(async (fn: (tx: unknown) => unknown) => fn(tx));
    const at = new Date("2026-11-07T12:00:00Z");

    expect(await floorPlanSectionService.delete("v1", "s1", ACTOR, at)).toBe(true);

    expect(materialise).toHaveBeenCalledWith(tx, {
      venueId: "v1",
      sectionIds: ["s1"],
      now: at,
      actor: ACTOR,
    });
    expect(order).toEqual(["materialise", "delete"]);
    expect(tx.floorPlanSection.deleteMany).toHaveBeenCalledWith({
      where: { id: "s1", venueId: "v1" },
    });
  });

  it("reorders only distinct sections of the floor plan in this venue", async () => {
    expect(await floorPlanSectionService.reorder("v1", "f1", [])).toBeNull();
    expect(await floorPlanSectionService.reorder("v1", "f1", ["a", "a"])).toBeNull();
    expect(db.$transaction).not.toHaveBeenCalled();

    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(2),
      floorPlanSection: {
        count: vi.fn().mockResolvedValue(1),
        updateMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([row]),
      },
    };
    db.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx));
    await floorPlanSectionService.reorder("v1", "f1", ["a", "b"]);
    // 1 owned of 2 requested: nothing written
    expect(tx.$executeRaw).not.toHaveBeenCalled();

    tx.floorPlanSection.count.mockResolvedValue(2);
    expect(await floorPlanSectionService.reorder("v1", "f1", ["a", "b"])).toHaveLength(1);
    // One batched statement, not one round-trip per row.
    expect(tx.floorPlanSection.updateMany).not.toHaveBeenCalled();
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(boundValues(tx.$executeRaw.mock.calls[0]!)).toEqual(
      expect.arrayContaining(["a", 0, "b", 1, "f1", "v1"])
    );
  });

  describe("assignTables", () => {
    const tx = {
      $queryRaw: vi.fn(),
      table: {
        count: vi.fn(),
        updateMany: vi.fn(),
        findMany: vi.fn(),
      },
    };
    beforeEach(() => {
      db.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx));
    });

    it("returns null for an unknown section", async () => {
      tx.$queryRaw.mockResolvedValueOnce([]);
      expect(await floorPlanSectionService.assignTables("v1", "s9", ["t1"])).toBeNull();
      expect(tx.table.updateMany).not.toHaveBeenCalled();
    });

    it("locks the section row FOR SHARE inside the transaction so a concurrent delete returns null", async () => {
      tx.$queryRaw.mockResolvedValueOnce([]);
      expect(await floorPlanSectionService.assignTables("v1", "s1", ["t1"])).toBeNull();
      expect(db.floorPlanSection.findFirst).not.toHaveBeenCalled();
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      const sqlStrings = (tx.$queryRaw.mock.calls[0]?.[0] as unknown as string[]) ?? [];
      expect(Array.isArray(sqlStrings) ? sqlStrings.join(" ") : String(sqlStrings)).toContain(
        "FOR SHARE"
      );
    });

    it("clears section membership cleanly for empty tableIds without redundant count or assign writes", async () => {
      tx.$queryRaw.mockResolvedValueOnce([{ floorPlanId: "f1" }]);
      tx.table.updateMany.mockResolvedValueOnce({ count: 2 });

      expect(await floorPlanSectionService.assignTables("v1", "s1", [])).toEqual([]);
      expect(tx.table.count).not.toHaveBeenCalled();
      expect(tx.table.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.table.updateMany).toHaveBeenCalledWith({
        where: { venueId: "v1", sectionId: "s1" },
        data: { sectionId: null },
      });
    });

    it("refuses tables outside the section's floor plan and venue", async () => {
      tx.$queryRaw.mockResolvedValueOnce([{ floorPlanId: "f1" }]);
      tx.table.count.mockResolvedValue(0);
      expect(await floorPlanSectionService.assignTables("v1", "s1", ["t1"])).toBeNull();
      expect(tx.table.count).toHaveBeenCalledWith({
        where: { id: { in: ["t1"] }, venueId: "v1", floorPlanId: "f1" },
      });
      expect(tx.table.updateMany).not.toHaveBeenCalled();
    });

    it("makes the given tables the section's membership and frees the rest", async () => {
      tx.$queryRaw.mockResolvedValueOnce([{ floorPlanId: "f1" }]);
      tx.table.count.mockResolvedValue(2);
      tx.table.findMany.mockResolvedValue([]);
      await floorPlanSectionService.assignTables("v1", "s1", ["t1", "t2"]);
      expect(tx.table.updateMany).toHaveBeenNthCalledWith(1, {
        where: { venueId: "v1", sectionId: "s1", id: { notIn: ["t1", "t2"] } },
        data: { sectionId: null },
      });
      expect(tx.table.updateMany).toHaveBeenNthCalledWith(2, {
        where: { id: { in: ["t1", "t2"] }, venueId: "v1", floorPlanId: "f1" },
        data: { sectionId: "s1" },
      });
    });
  });

  describe("floor material", () => {
    it("returns the stored material, and null for a section with no floor finish", async () => {
      db.floorPlanSection.findMany.mockResolvedValue([
        { ...row, floorMaterial: "hardwood" },
        { ...row, id: "s2", floorMaterial: null },
      ]);
      const [withMaterial, without] = await floorPlanSectionService.list("v1");
      expect(withMaterial?.floorMaterial).toBe("hardwood");
      expect(without?.floorMaterial).toBeNull();
    });

    it("writes a material on create and clears one on update", async () => {
      db.floorPlan.findFirst.mockResolvedValue({ id: "f1" });
      db.floorPlanSection.create.mockResolvedValue({ ...row, floorMaterial: "tile" });
      await floorPlanSectionService.create("v1", {
        floorPlanId: "f1",
        name: "Patio",
        floorMaterial: "tile",
      });
      expect(db.floorPlanSection.create.mock.calls[0]?.[0]).toEqual({
        data: { floorPlanId: "f1", name: "Patio", floorMaterial: "tile", venueId: "v1" },
      });

      db.floorPlanSection.updateMany.mockResolvedValue({ count: 1 });
      db.floorPlanSection.findFirst.mockResolvedValue({ ...row, floorMaterial: null });
      await floorPlanSectionService.update("v1", "s1", { floorMaterial: null });
      expect(db.floorPlanSection.updateMany.mock.calls[0]?.[0]).toEqual({
        where: { id: "s1", venueId: "v1" },
        data: { floorMaterial: null },
      });
    });
  });
});
