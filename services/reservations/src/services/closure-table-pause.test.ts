import { describe, it, expect, vi, beforeEach } from "vitest";

const findFirstBlock = vi.fn();
vi.mock("./database.js", () => ({
  prisma: {
    availabilityBlock: { findFirst: findFirstBlock },
  },
}));

const { isTablePause } = await import("./closure-table-pause.js");

const storedBlock = {
  targetKind: "table",
  venueServiceId: null,
  channels: [],
  sectionId: null,
  repeatWeekdays: [],
  window: null,
  _count: { tables: 2 },
};

describe("isTablePause (ADR-041 V2 AvailabilityBlock)", () => {
  beforeEach(() => {
    findFirstBlock.mockReset();
  });

  it("reads the live AvailabilityBlock of this venue only", async () => {
    findFirstBlock.mockResolvedValue(storedBlock);
    await expect(isTablePause("venue-1", "blk-1")).resolves.toBe(true);
    expect(findFirstBlock.mock.calls[0]?.[0].where).toEqual({
      id: "blk-1",
      venueId: "venue-1",
      deletedAt: null,
    });
  });

  it("answers false for an unknown block", async () => {
    findFirstBlock.mockResolvedValue(null);
    await expect(isTablePause("venue-1", "nope")).resolves.toBe(false);
  });

  it.each([
    ["a whole-venue block", { targetKind: "venue", _count: { tables: 0 } }],
    ["a section block", { targetKind: "section", sectionId: "sec-1", _count: { tables: 0 } }],
    ["a service block", { targetKind: "service", venueServiceId: "svc-1", _count: { tables: 0 } }],
    ["a channel block", { targetKind: "channel", channels: ["online"], _count: { tables: 0 } }],
    ["a repeating table block", { repeatWeekdays: [5] }],
    ["a windowed table block", { window: { version: 1, from: 1020, to: 1320 } }],
    ["a table block with no tables", { _count: { tables: 0 } }],
  ])("answers false for %s", async (_label, over) => {
    findFirstBlock.mockResolvedValue({ ...storedBlock, ...over });
    await expect(isTablePause("venue-1", "blk-1")).resolves.toBe(false);
  });
});
