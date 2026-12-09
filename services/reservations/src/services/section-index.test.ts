import { describe, expect, it, vi } from "vitest";
import { loadSectionIndex, NO_SECTIONS } from "./section-index.js";

describe("loadSectionIndex", () => {
  it("maps each section to its own table ids, and collects all section ids", async () => {
    const findMany = vi.fn(async () => [
      { id: "sec-1", tables: [{ id: "tbl-1" }, { id: "tbl-2" }] },
      { id: "sec-2", tables: [{ id: "tbl-3" }] },
    ]);
    const db = { floorPlanSection: { findMany } } as never;

    const index = await loadSectionIndex(db, "venue-1");

    expect(index.ids).toEqual(new Set(["sec-1", "sec-2"]));
    expect(index.membership).toEqual(
      new Map([
        ["sec-1", ["tbl-1", "tbl-2"]],
        ["sec-2", ["tbl-3"]],
      ])
    );
    expect(findMany).toHaveBeenCalledWith({
      where: { venueId: "venue-1" },
      select: { id: true, tables: { select: { id: true } } },
    });
  });

  it("maps a section with no tables to an empty membership list", async () => {
    const db = {
      floorPlanSection: {
        findMany: vi.fn(async () => [{ id: "sec-1", tables: [] }]),
      },
    } as never;

    const index = await loadSectionIndex(db, "venue-1");

    expect(index.membership).toEqual(new Map([["sec-1", []]]));
  });

  it("returns an empty index for a venue with no sections", async () => {
    const db = { floorPlanSection: { findMany: vi.fn(async () => []) } } as never;

    const index = await loadSectionIndex(db, "venue-1");

    expect(index).toEqual(NO_SECTIONS);
  });
});
