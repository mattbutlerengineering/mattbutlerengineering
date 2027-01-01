import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      table: { findUnique: vi.fn(), updateMany: vi.fn() },
      tableEvent: { create: vi.fn(), findFirst: vi.fn() },
      reservation: { findFirst: vi.fn() },
    },
  });
});

import { prisma } from "./database.js";
import { TableConcurrentUpdateError } from "./table.js";
import { stepBackOffer, stepTableBack } from "./table-step-back.js";

const NOW = new Date("2027-01-02T02:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const change = (fromStatus: string, toStatus: string, overrides: Record<string, unknown> = {}) => ({
  fromStatus,
  toStatus,
  reservationId: null,
  createdAt: ago(5_000),
  ...overrides,
});

/** The table's status, its latest change, and the sitting that was last recorded at it. */
function given(
  status: string,
  latest: ReturnType<typeof change> | null,
  lastSitting: { reservationId: string | null } | null = null,
  before: ReturnType<typeof change> | null = null
) {
  vi.mocked(prisma.table.findUnique).mockResolvedValue({
    id: "t1",
    venueId: "v1",
    status,
    createdAt: NOW,
    updatedAt: NOW,
  } as never);
  vi.mocked(prisma.tableEvent.findFirst).mockImplementation(((args: {
    where: { toStatus?: string };
    skip?: number;
  }) =>
    Promise.resolve(
      args.where.toStatus === "OCCUPIED" ? lastSitting : args.skip ? before : latest
    )) as never);
  vi.mocked(prisma.table.updateMany).mockResolvedValue({ count: 1 } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: NOW });
  return () => vi.useRealTimers();
});

describe("taking back a wrong table status (ADR-099)", () => {
  it.each([
    ["AVAILABLE", "OCCUPIED"],
    ["OCCUPIED", "DIRTY"],
    ["DIRTY", "READY"],
    ["READY", "AVAILABLE"],
  ])("puts a table back to %s right after it went to %s", async (from, to) => {
    given(to, change(from, to));
    await expect(stepBackOffer("t1")).resolves.toEqual({ status: from, forMs: 295_000 });

    await stepTableBack("t1", from, "user-9", null);

    expect(prisma.table.updateMany).toHaveBeenCalledWith({
      where: { id: "t1", status: to },
      data: { status: from },
    });
    expect(prisma.tableEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ tableId: "t1", fromStatus: to, toStatus: from }),
    });
  });

  it.each([
    [
      "the change is more than 5 minutes old",
      "READY",
      change("DIRTY", "READY", { createdAt: ago(300_001) }),
    ],
    ["the table has no recorded change", "READY", null],
    ["something else changed it since", "READY", change("OCCUPIED", "DIRTY")],
    ["the change was itself a step back", "DIRTY", change("READY", "DIRTY")],
    [
      "a booking was seated there",
      "OCCUPIED",
      change("AVAILABLE", "OCCUPIED", { reservationId: "r1" }),
    ],
  ])("refuses when %s", async (_why, status, latest) => {
    given(status, latest);
    await expect(stepBackOffer("t1")).resolves.toBeNull();
    await expect(stepTableBack("t1", latest?.fromStatus ?? "DIRTY")).rejects.toThrow(
      TableConcurrentUpdateError
    );
    expect(prisma.table.updateMany).not.toHaveBeenCalled();
  });

  it("leaves an open booking's cleared table to the undo that knows its party", async () => {
    given("DIRTY", change("OCCUPIED", "DIRTY"), { reservationId: "r1" });
    vi.mocked(prisma.reservation.findFirst).mockResolvedValue({ id: "r1" } as never);
    await expect(stepBackOffer("t1")).resolves.toBeNull();
    await expect(stepTableBack("t1", "OCCUPIED")).rejects.toThrow(TableConcurrentUpdateError);
  });

  it("puts a table back after the clear of a booking that is already completed", async () => {
    given("DIRTY", change("OCCUPIED", "DIRTY"), { reservationId: "r1" });
    vi.mocked(prisma.reservation.findFirst).mockResolvedValue(null);
    await expect(stepBackOffer("t1")).resolves.toEqual({ status: "OCCUPIED", forMs: 295_000 });
  });

  // "Mark available" on a dirty table writes Ready and then Available.
  it("puts a table back to dirty when one press took it through ready", async () => {
    given(
      "AVAILABLE",
      change("READY", "AVAILABLE"),
      null,
      change("DIRTY", "READY", { createdAt: ago(5_400) })
    );
    await expect(stepBackOffer("t1")).resolves.toEqual({ status: "DIRTY", forMs: 295_000 });
    await stepTableBack("t1", "DIRTY");
    expect(prisma.table.updateMany).toHaveBeenCalledWith({
      where: { id: "t1", status: "AVAILABLE" },
      data: { status: "DIRTY" },
    });
  });

  it("puts it back to ready when ready was a press of its own", async () => {
    given(
      "AVAILABLE",
      change("READY", "AVAILABLE"),
      null,
      change("DIRTY", "READY", { createdAt: ago(20_000) })
    );
    await expect(stepBackOffer("t1")).resolves.toEqual({ status: "READY", forMs: 295_000 });
  });

  it("refuses a status the table did not come from", async () => {
    given("READY", change("DIRTY", "READY"));
    await expect(stepTableBack("t1", "AVAILABLE")).rejects.toThrow(TableConcurrentUpdateError);
  });

  it("refuses when another change lands first", async () => {
    given("READY", change("DIRTY", "READY"));
    vi.mocked(prisma.table.updateMany).mockResolvedValue({ count: 0 } as never);
    await expect(stepTableBack("t1", "DIRTY")).rejects.toThrow(TableConcurrentUpdateError);
    expect(prisma.tableEvent.create).not.toHaveBeenCalled();
  });

  it("answers null for a table that is not there", async () => {
    given("READY", null);
    vi.mocked(prisma.table.findUnique).mockResolvedValue(null);
    await expect(stepTableBack("t1", "DIRTY")).resolves.toBeNull();
  });
});
