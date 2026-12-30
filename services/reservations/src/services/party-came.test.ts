import { describe, it, expect, vi } from "vitest";

const mockTx = {
  tableEvent: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
};

vi.mock("./database.js", () => ({ prisma: {} }));

vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: vi.fn((_prisma: unknown, _venueId: unknown, fn: (tx: unknown) => unknown) =>
    fn(mockTx)
  ),
}));

import { partyCame } from "./party-came.js";

/** Mirrors the module's own SAME_VISIT_MS (12h), kept local: not part of its public surface. */
const SAME_VISIT_MINUTES = 12 * 60;

const NOW = new Date("2026-12-15T19:00:00Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

const booking = (startTime: Date) => ({
  id: "r1",
  venueId: "v1",
  startTime: startTime.toISOString(),
});

describe("partyCame (#15299 follow-up)", () => {
  it("is false without a venue, and never queries the database", async () => {
    expect(await partyCame({ ...booking(at(0)), venueId: null })).toBe(false);
    expect(mockTx.tableEvent.findMany).not.toHaveBeenCalled();
  });

  it("is false when the booking's party was never recorded as seated", async () => {
    mockTx.tableEvent.findMany.mockResolvedValueOnce([]);

    expect(await partyCame({ ...booking(at(0)), venueId: "v1" })).toBe(false);
  });

  it("is true when seated and still sitting for this same visit", async () => {
    mockTx.tableEvent.findMany.mockResolvedValueOnce([{ tableId: "t1", createdAt: at(-30) }]);
    mockTx.tableEvent.findFirst.mockResolvedValueOnce(null);

    expect(await partyCame({ ...booking(at(0)), venueId: "v1" })).toBe(true);
  });

  it("is false when the old sitting is too far before a booking moved to a later visit", async () => {
    mockTx.tableEvent.findMany.mockResolvedValueOnce([{ tableId: "t1", createdAt: at(0) }]);
    mockTx.tableEvent.findFirst.mockResolvedValueOnce(null);

    expect(await partyCame({ ...booking(at(SAME_VISIT_MINUTES + 60)), venueId: "v1" })).toBe(false);
  });

  it("is true when the table was cleared shortly before the booking's start", async () => {
    mockTx.tableEvent.findMany.mockResolvedValueOnce([{ tableId: "t1", createdAt: at(-60) }]);
    mockTx.tableEvent.findFirst.mockResolvedValueOnce({ createdAt: at(-5) });

    expect(await partyCame({ ...booking(at(0)), venueId: "v1" })).toBe(true);
  });

  it("is false when the table was cleared, then booked again for a later visit", async () => {
    mockTx.tableEvent.findMany.mockResolvedValueOnce([{ tableId: "t1", createdAt: at(-120) }]);
    mockTx.tableEvent.findFirst.mockResolvedValueOnce({ createdAt: at(-100) });

    expect(await partyCame({ ...booking(at(0)), venueId: "v1" })).toBe(false);
  });
});
