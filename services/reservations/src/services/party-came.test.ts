import { beforeEach, describe, expect, it, vi } from "vitest";

import { partyCame } from "./party-came.js";

const tx = vi.hoisted(() => ({
  tableEvent: { findMany: vi.fn(), findFirst: vi.fn() },
}));

vi.mock("./database.js", () => ({ prisma: {} }));
vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: vi.fn(async (_db: unknown, _venue: string, work: (t: typeof tx) => unknown) =>
    work(tx)
  ),
}));

const HOUR = 60 * 60_000;
const at = (hours: number) => new Date(Date.UTC(2026, 11, 30, 12) + hours * HOUR);
const booking = (startHours: number) => ({
  id: "r1",
  venueId: "v1",
  startTime: at(startHours).toISOString(),
});

/** One sitting at `satHours`; `clearHours` is when the table was next cleared, if it was. */
function history(satHours: number, clearHours?: number) {
  tx.tableEvent.findMany.mockResolvedValue([{ tableId: "t1", createdAt: at(satHours) }]);
  tx.tableEvent.findFirst.mockResolvedValue(
    clearHours === undefined ? null : { createdAt: at(clearHours) }
  );
}

describe("partyCame", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is false without a venue", async () => {
    expect(await partyCame({ ...booking(0), venueId: "" } as never)).toBe(false);
  });

  it("is false when the party was never seated", async () => {
    tx.tableEvent.findMany.mockResolvedValue([]);
    expect(await partyCame(booking(0) as never)).toBe(false);
  });

  it("is true while the party still sits for a booking of the same visit", async () => {
    history(0);
    expect(await partyCame(booking(0) as never)).toBe(true);
  });

  it("is false for a sitting still going on that began on another day", async () => {
    history(-13);
    expect(await partyCame(booking(0) as never)).toBe(false);
  });

  it("is true once the party left and its booking has started", async () => {
    history(0, 1);
    expect(await partyCame(booking(0) as never)).toBe(true);
  });

  it("is false when the sitting ended well ahead of the booking's time", async () => {
    history(-4, -3);
    expect(await partyCame(booking(0) as never)).toBe(false);
  });
});
