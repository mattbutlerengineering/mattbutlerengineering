import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createMenuStructureTools } from "./gen-agent-menu-structure-tools.js";

function createMockLogger(): FastifyBaseLogger {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    trace: vi.fn(),
    child: vi.fn(),
    silent: vi.fn(),
    level: "info",
  } as unknown as FastifyBaseLogger;
}

function createMockApiClient() {
  return {
    menus: {
      list: vi.fn(),
      getById: vi.fn(),
      create: vi.fn(),
      reorderSections: vi.fn(),
      reorderItems: vi.fn(),
    },
  };
}

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

const MENUS = [{ id: "m1", venueId: "v1", name: "Dinner", slug: "dinner", status: "ACTIVE" }];

function section(fields: Record<string, unknown>) {
  return { id: "s1", venueId: "v1", menuId: "m1", name: "Mains", items: [], ...fields };
}

const DINNER = {
  ...MENUS[0],
  sections: [
    section({
      items: [
        { id: "i1", name: "Steak" },
        { id: "i2", name: "Burger" },
      ],
    }),
    section({ id: "s2", name: "Desserts", items: [{ id: "i3", name: "Cake" }] }),
  ],
};

describe("menu structure chat tools", () => {
  let log: FastifyBaseLogger;
  let api: ReturnType<typeof createMockApiClient>;

  beforeEach(() => {
    log = createMockLogger();
    api = createMockApiClient();
    api.menus.list.mockResolvedValue(MENUS);
    api.menus.getById.mockResolvedValue(DINNER);
    api.menus.create.mockResolvedValue(MENUS[0]);
    api.menus.reorderSections.mockResolvedValue([]);
    api.menus.reorderItems.mockResolvedValue([]);
  });

  function run(toolName: string, input: Record<string, unknown>) {
    const tools = createMenuStructureTools(log, api as never, { venueId: "v1" });
    return tools[toolName]!.execute!(input as never, toolCtx);
  }

  describe("create_menu", () => {
    it("creates a draft menu with a slug built from the name", async () => {
      const result = await run("create_menu", {
        name: "Weekend Brunch!",
        description: "Weekends only",
      });

      expect(api.menus.create).toHaveBeenCalledWith("v1", {
        name: "Weekend Brunch!",
        slug: "weekend-brunch",
        description: "Weekends only",
        status: "DRAFT",
      });
      expect(result).toMatchObject({ created: true, menu: "Weekend Brunch!", status: "DRAFT" });
    });

    it("drops apostrophes from the slug (#15632)", async () => {
      await run("create_menu", { name: "Chef’s Tasting" });

      expect(api.menus.create).toHaveBeenCalledWith(
        "v1",
        expect.objectContaining({ slug: "chefs-tasting" })
      );
    });

    it("refuses a name with no letters or digits, naming nothing changed", async () => {
      const result = await run("create_menu", { name: "!!!" });

      expect(result).toMatchObject({ error: "A menu name needs letters or digits in it." });
      expect(api.menus.create).not.toHaveBeenCalled();
    });

    it("refuses a name that already exists, case-insensitively", async () => {
      const result = await run("create_menu", { name: "dinner" });

      expect(result).toMatchObject({
        error: expect.stringContaining("A menu called dinner already exists"),
      });
      expect(api.menus.create).not.toHaveBeenCalled();
    });

    it("refuses a name whose slug collides with an existing menu's slug", async () => {
      const result = await run("create_menu", { name: "Dinner!" });

      expect(result).toMatchObject({
        error: expect.stringContaining("A menu called Dinner! already exists"),
      });
      expect(api.menus.create).not.toHaveBeenCalled();
    });
  });

  describe("reorder_menu_sections", () => {
    it("reorders sections by name, case-insensitively", async () => {
      const result = await run("reorder_menu_sections", {
        menu: "Dinner",
        sections: ["desserts", "MAINS"],
      });

      expect(api.menus.reorderSections).toHaveBeenCalledWith("v1", "m1", ["s2", "s1"]);
      expect(result).toMatchObject({
        reordered: true,
        menu: "Dinner",
        order: ["Desserts", "Mains"],
      });
    });

    it("refuses an unknown section name, naming nothing changed", async () => {
      const result = await run("reorder_menu_sections", {
        menu: "Dinner",
        sections: ["Mains", "Appetizers"],
      });

      expect(result).toMatchObject({
        error: "No section called Appetizers on Dinner. Nothing was changed.",
      });
      expect(api.menus.reorderSections).not.toHaveBeenCalled();
    });

    it("refuses a section named twice in the new order", async () => {
      const result = await run("reorder_menu_sections", {
        menu: "Dinner",
        sections: ["Mains", "Mains"],
      });

      expect(result).toMatchObject({ error: "Mains is listed twice. Nothing was changed." });
      expect(api.menus.reorderSections).not.toHaveBeenCalled();
    });

    it("refuses an order that leaves a section out", async () => {
      const result = await run("reorder_menu_sections", { menu: "Dinner", sections: ["Mains"] });

      expect(result).toMatchObject({
        error:
          "The new order leaves out Desserts. Name every section on Dinner, in the order wanted. Nothing was changed.",
      });
      expect(api.menus.reorderSections).not.toHaveBeenCalled();
    });

    it("refuses when two sections share a name", async () => {
      api.menus.getById.mockResolvedValue({
        ...DINNER,
        sections: [section({}), section({ id: "s9" })],
      });

      const result = await run("reorder_menu_sections", { menu: "Dinner", sections: ["Mains"] });

      expect(result).toMatchObject({
        error: "2 sections on Dinner are called Mains. Rename one on the Menus page first.",
      });
      expect(api.menus.reorderSections).not.toHaveBeenCalled();
    });
  });

  describe("reorder_menu_items", () => {
    it("reorders a section's items by name", async () => {
      const result = await run("reorder_menu_items", {
        menu: "Dinner",
        section: "mains",
        items: ["Burger", "Steak"],
      });

      expect(api.menus.reorderItems).toHaveBeenCalledWith("v1", "m1", "s1", ["i2", "i1"]);
      expect(result).toMatchObject({
        reordered: true,
        menu: "Dinner",
        section: "Mains",
        order: ["Burger", "Steak"],
      });
    });

    it("refuses an unknown section name", async () => {
      const result = await run("reorder_menu_items", {
        menu: "Dinner",
        section: "Starters",
        items: ["Steak"],
      });

      expect(result).toMatchObject({
        error: "No section called Starters on Dinner. The sections are: Mains, Desserts.",
      });
      expect(api.menus.reorderItems).not.toHaveBeenCalled();
    });

    it("refuses when two sections share the named section's name", async () => {
      api.menus.getById.mockResolvedValue({
        ...DINNER,
        sections: [section({}), section({ id: "s9" })],
      });

      const result = await run("reorder_menu_items", {
        menu: "Dinner",
        section: "Mains",
        items: ["Steak"],
      });

      expect(result).toMatchObject({
        error: "2 sections on Dinner are called Mains. Rename one on the Menus page first.",
      });
      expect(api.menus.reorderItems).not.toHaveBeenCalled();
    });

    it("refuses an unknown item name within the section, naming nothing changed", async () => {
      const result = await run("reorder_menu_items", {
        menu: "Dinner",
        section: "Mains",
        items: ["Steak", "Fries"],
      });

      expect(result).toMatchObject({
        error: "No item called Fries on the Mains section. Nothing was changed.",
      });
      expect(api.menus.reorderItems).not.toHaveBeenCalled();
    });

    it("refuses an order that leaves an item out", async () => {
      const result = await run("reorder_menu_items", {
        menu: "Dinner",
        section: "Mains",
        items: ["Steak"],
      });

      expect(result).toMatchObject({
        error:
          "The new order leaves out Burger. Name every item on the Mains section, in the order wanted. Nothing was changed.",
      });
      expect(api.menus.reorderItems).not.toHaveBeenCalled();
    });
  });
});
