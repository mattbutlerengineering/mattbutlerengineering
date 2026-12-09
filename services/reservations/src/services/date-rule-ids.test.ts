import { describe, expect, it, vi } from "vitest";
import { loadDateRuleIds } from "./date-rule-ids.js";

describe("loadDateRuleIds", () => {
  it("returns the venue's date rule ids, soft-deleted ones included", async () => {
    const findMany = vi.fn(async () => [{ id: "rule-1" }, { id: "rule-2" }]);
    const db = { dateRule: { findMany } } as never;

    const ids = await loadDateRuleIds(db, "venue-1");

    expect(ids).toEqual(new Set(["rule-1", "rule-2"]));
    expect(findMany).toHaveBeenCalledWith({
      where: { venueId: "venue-1" },
      select: { id: true },
    });
  });

  it("returns an empty set for a venue with no date rules", async () => {
    const db = { dateRule: { findMany: vi.fn(async () => []) } } as never;

    const ids = await loadDateRuleIds(db, "venue-1");

    expect(ids).toEqual(new Set());
  });
});
