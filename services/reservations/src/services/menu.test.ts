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
    aggregate: vi.fn(),
  });
  return createMockDatabaseService({
    prisma: {
      menu: delegate(),
      menuSection: delegate(),
      menuItem: delegate(),
      $transaction: vi.fn(),
    },
  });
});

vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));

import { menuService, MenuSlugConflictError } from "./menu.js";
import { prisma } from "./database.js";

type Delegate = Record<
  "findMany" | "findFirst" | "create" | "updateMany" | "deleteMany" | "count" | "aggregate",
  Mock
>;
const db = prisma as unknown as {
  menu: Delegate;
  menuSection: Delegate;
  menuItem: Delegate;
  $transaction: Mock;
};

/** The `where` of the nth call's first argument. */
function whereOf(mock: Mock, call = 0): unknown {
  return (mock.mock.calls[call]?.[0] as { where: unknown }).where;
}

beforeEach(() => {
  vi.clearAllMocks();
  db.menuSection.aggregate.mockResolvedValue({ _max: { displayOrder: null } });
  db.menuItem.aggregate.mockResolvedValue({ _max: { displayOrder: null } });
});

/** Every bound value of a tagged-template `$executeRaw` call, nested `Prisma.join`s included. */
function boundValues(call: unknown[]): unknown[] {
  const walk = (v: unknown): unknown[] =>
    v && typeof v === "object" && Array.isArray((v as { values?: unknown }).values)
      ? (v as { values: unknown[] }).values.flatMap(walk)
      : [v];
  return call.slice(1).flatMap(walk);
}

describe("menuService", () => {
  it("filters every menu read and write by venueId", async () => {
    db.menu.findFirst.mockResolvedValue(null);
    db.menu.updateMany.mockResolvedValue({ count: 0 });
    db.menu.deleteMany.mockResolvedValue({ count: 0 });

    expect(await menuService.getById("v1", "m1")).toBeNull();
    expect(await menuService.update("v1", "m1", { name: "x" })).toBeNull();
    expect(await menuService.delete("v1", "m1")).toBe(false);

    expect(whereOf(db.menu.findFirst)).toEqual({ id: "m1", venueId: "v1" });
    expect(whereOf(db.menu.updateMany)).toEqual({ id: "m1", venueId: "v1" });
    expect(whereOf(db.menu.deleteMany)).toEqual({ id: "m1", venueId: "v1" });
  });

  it("maps a duplicate (venueId, slug) to MenuSlugConflictError", async () => {
    db.menu.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    await expect(
      menuService.create("v1", { name: "Dinner", slug: "dinner" })
    ).rejects.toBeInstanceOf(MenuSlugConflictError);
  });

  it("rethrows unrelated create errors", async () => {
    db.menu.create.mockRejectedValue(new Error("boom"));
    await expect(menuService.create("v1", { name: "Dinner", slug: "dinner" })).rejects.toThrow(
      "boom"
    );
  });

  it("stamps the venueId on created sections and refuses a menu outside the venue", async () => {
    db.menu.findFirst.mockResolvedValueOnce(null);
    expect(await menuService.createSection("v1", "other", { name: "x" })).toBeNull();
    expect(whereOf(db.menu.findFirst)).toEqual({ id: "other", venueId: "v1" });
    expect(db.menuSection.create).not.toHaveBeenCalled();
  });

  it("refuses an empty reorder list without touching the database", async () => {
    expect(await menuService.reorderSections("v1", "m1", [])).toBeNull();
    expect(await menuService.reorderItems("v1", "m1", "s1", [])).toBeNull();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("refuses a reorder with duplicated ids without touching the database", async () => {
    expect(await menuService.reorderSections("v1", "m1", ["a", "a"])).toBeNull();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("reorder writes displayOrder = index, all scoped to the venue", async () => {
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(2),
      menuSection: {
        count: vi.fn().mockResolvedValue(2),
        updateMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    db.$transaction.mockImplementation((fn: (t: unknown) => unknown) => fn(tx));

    await menuService.reorderSections("v1", "m1", ["s2", "s1"]);

    expect(tx.menuSection.count.mock.calls[0]?.[0].where).toEqual({
      id: { in: ["s2", "s1"] },
      menuId: "m1",
      venueId: "v1",
    });
    // One batched statement, not one round-trip per row.
    expect(tx.menuSection.updateMany).not.toHaveBeenCalled();
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(boundValues(tx.$executeRaw.mock.calls[0]!)).toEqual(
      expect.arrayContaining(["s2", 0, "s1", 1, "m1", "v1"])
    );
  });

  it("reorderItems writes displayOrder = index in one batched statement", async () => {
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(2),
      menuSection: { count: vi.fn().mockResolvedValue(1) },
      menuItem: {
        count: vi.fn().mockResolvedValue(2),
        updateMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    db.$transaction.mockImplementation((fn: (t: unknown) => unknown) => fn(tx));

    await menuService.reorderItems("v1", "m1", "s1", ["i2", "i1"]);

    expect(tx.menuItem.updateMany).not.toHaveBeenCalled();
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(boundValues(tx.$executeRaw.mock.calls[0]!)).toEqual(
      expect.arrayContaining(["i2", 0, "i1", 1, "s1", "v1"])
    );
  });

  it("reorder writes nothing when an id is not owned by the menu in this venue", async () => {
    const tx = {
      menuSection: { count: vi.fn().mockResolvedValue(1), updateMany: vi.fn(), findMany: vi.fn() },
    };
    db.$transaction.mockImplementation((fn: (t: unknown) => unknown) => fn(tx));

    expect(await menuService.reorderSections("v1", "m1", ["s1", "foreign"])).toBeNull();
    expect(tx.menuSection.updateMany).not.toHaveBeenCalled();
  });

  it("item mutations are confined to the section, its menu and the venue", async () => {
    db.menuItem.updateMany.mockResolvedValue({ count: 0 });
    db.menuItem.deleteMany.mockResolvedValue({ count: 0 });

    expect(await menuService.updateItem("v1", "m1", "s1", "i1", { name: "x" })).toBeNull();
    expect(await menuService.deleteItem("v1", "m1", "s1", "i1")).toBe(false);

    const where = { id: "i1", sectionId: "s1", venueId: "v1", section: { menuId: "m1" } };
    expect(whereOf(db.menuItem.updateMany)).toEqual(where);
    expect(whereOf(db.menuItem.deleteMany)).toEqual(where);
  });

  it("drops body keys that would move a row across venues (mass assignment)", async () => {
    const evil = { name: "x", id: "forged", venueId: "B", menuId: "B-menu", sectionId: "B-sec" };
    db.menuSection.updateMany.mockResolvedValue({ count: 0 });
    db.menuItem.updateMany.mockResolvedValue({ count: 0 });
    db.menu.updateMany.mockResolvedValue({ count: 0 });

    await menuService.updateSection("A", "m1", "s1", evil as never);
    await menuService.updateItem("A", "m1", "s1", "i1", evil as never);
    await menuService.update("A", "m1", evil as never);

    for (const mock of [db.menuSection.updateMany, db.menuItem.updateMany, db.menu.updateMany]) {
      expect((mock.mock.calls[0]?.[0] as { data: unknown }).data).toEqual({ name: "x" });
    }
  });

  it("create ignores forged id and ownership keys in the body", async () => {
    db.menu.findFirst.mockResolvedValue({ id: "m1" });
    db.menuSection.findFirst.mockResolvedValue({ id: "s1" });
    db.menu.create.mockResolvedValue({ id: "new" });
    db.menuSection.create.mockResolvedValue({ id: "new" });
    db.menuItem.create.mockResolvedValue({ id: "new" });
    const evil = { name: "x", id: "forged", venueId: "B", menuId: "B-menu", sectionId: "B-sec" };

    await menuService.create("A", { ...evil, slug: "x" } as never).catch(() => undefined);
    await menuService.createSection("A", "m1", evil as never).catch(() => undefined);
    await menuService
      .createItem("A", "m1", "s1", { ...evil, priceCents: 1 } as never)
      .catch(() => undefined);

    const created = (m: Mock) => (m.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
    expect(created(db.menu.create)).toEqual({ name: "x", slug: "x", venueId: "A" });
    expect(created(db.menuSection.create)).toEqual({
      name: "x",
      displayOrder: 0,
      venueId: "A",
      menuId: "m1",
    });
    expect(created(db.menuItem.create)).toEqual({
      name: "x",
      priceCents: 1,
      displayOrder: 0,
      venueId: "A",
      sectionId: "s1",
    });
  });

  it("appends a new section or item after its siblings, keeping an explicit order", async () => {
    db.menu.findFirst.mockResolvedValue({ id: "m1" });
    db.menuSection.findFirst.mockResolvedValue({ id: "s1" });
    db.menuSection.create.mockResolvedValue({ id: "new" });
    db.menuItem.create.mockResolvedValue({ id: "new" });
    db.menuSection.aggregate.mockResolvedValue({ _max: { displayOrder: 1 } });
    db.menuItem.aggregate.mockResolvedValue({ _max: { displayOrder: 2 } });
    const orderOf = (m: Mock, call: number) =>
      (m.mock.calls[call]?.[0] as { data: { displayOrder: number } }).data.displayOrder;

    await menuService.createSection("v1", "m1", { name: "Desserts" });
    await menuService.createItem("v1", "m1", "s1", { name: "Tiramisu", priceCents: 900 });
    await menuService.createSection("v1", "m1", { name: "Specials", displayOrder: 0 });
    await menuService.createItem("v1", "m1", "s1", {
      name: "Bread",
      priceCents: 100,
      displayOrder: 0,
    });

    expect(orderOf(db.menuSection.create, 0)).toBe(2);
    expect(orderOf(db.menuItem.create, 0)).toBe(3);
    expect(orderOf(db.menuSection.create, 1)).toBe(0);
    expect(orderOf(db.menuItem.create, 1)).toBe(0);
    expect(whereOf(db.menuSection.aggregate)).toEqual({ menuId: "m1", venueId: "v1" });
    expect(whereOf(db.menuItem.aggregate)).toEqual({ sectionId: "s1", venueId: "v1" });
  });
});
