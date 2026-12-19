/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Deposit-before-confirm (ADR-040, #10479): split from confirm-hold.test.ts, which is past the
// file-size budget. The mocks mirror that file's.
vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: { findUnique: vi.fn() },
      reservationHold: { findUnique: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
      reservation: { create: vi.fn(), findFirst: vi.fn(), count: vi.fn(), findMany: vi.fn() },
      deposit: { findUnique: vi.fn() },
      guest: { findFirst: vi.fn() },
      $transaction: vi.fn(),
    },
  });
});

vi.mock("./availability.js", () => ({
  availabilityService: { fetchConflictData: vi.fn() },
}));

vi.mock("./assert-bookable.js", () => ({
  judgeBooking: vi.fn().mockResolvedValue({ kind: "ok" }),
}));

import { confirmHold } from "./confirm-hold.js";
import { prisma } from "./database.js";
import { availabilityService } from "./availability.js";
import { judgeBooking } from "./assert-bookable.js";
import { ROOMY_TABLE_ROW } from "./table-fit-row.test-support.js";

const NOW = new Date("2026-05-05T18:00:00Z");

const makeHold = (overrides: Record<string, unknown> = {}) => ({
  id: "hold-1",
  venueId: "venue-1",
  tableId: "table-1",
  date: new Date("2026-05-05"),
  startTime: new Date("2026-05-05T22:00:00Z"),
  endTime: new Date("2026-05-05T23:30:00Z"),
  partySize: 2,
  sessionId: "session-abc",
  expiresAt: new Date(NOW.getTime() + 10 * 60 * 1000),
  createdAt: NOW,
  memberWindow: false,
  ...overrides,
});

const makeDeposit = (status: string) => ({
  id: "dep-1",
  holdId: "hold-1",
  reservationId: null,
  status,
});

const reservationRow = (hold: ReturnType<typeof makeHold>) => ({
  id: "res-1",
  date: hold.date,
  startTime: hold.startTime,
  endTime: hold.endTime,
  partySize: hold.partySize,
  status: "CONFIRMED",
  notes: null,
  cancellationReason: null,
  cancellationNote: null,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: null,
  guestId: null,
  userId: null,
  tableId: hold.tableId,
  table: {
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
  },
  venueId: hold.venueId,
  createdAt: NOW,
  updatedAt: NOW,
});

function makeTx(
  create: ReturnType<typeof vi.fn>,
  depositUpdateMany = vi.fn(),
  holdDelete = vi.fn().mockResolvedValue(undefined)
) {
  depositUpdateMany.mockResolvedValue({ count: 1 });
  return {
    $executeRawUnsafe: vi.fn().mockResolvedValue(0),
    $executeRaw: vi.fn().mockResolvedValue(0),
    $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
    reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
    venue: { findUnique: vi.fn().mockResolvedValue({ settings: null }) },
    reservation: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create,
    },
    reservationHold: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      delete: holdDelete,
    },
    deposit: { updateMany: depositUpdateMany },
  };
}

const confirm = (extra: Record<string, unknown> = {}) =>
  confirmHold({
    holdId: "hold-1",
    sessionId: "session-abc",
    guestDetails: { guestName: "Jane Doe", guestEmail: "jane@example.com" },
    ...extra,
  });

describe("confirmHold: deposit before confirm (ADR-040)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: "venue-1",
      settings: null,
    } as never);
    vi.mocked(availabilityService.fetchConflictData).mockResolvedValue({
      reservations: [],
      holds: [],
    });
    vi.mocked(prisma.guest.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.reservation.count).mockResolvedValue(0);
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([]);
    vi.mocked(judgeBooking).mockResolvedValue({ kind: "ok" } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates no reservation and keeps the hold when the deposit is not authorised", async () => {
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(makeHold() as never);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(makeDeposit("pending") as never);

    const result = await confirm({ depositRequired: true });

    expect(result).toMatchObject({ success: false, refusal: { kind: "payment_required" } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.reservationHold.delete).not.toHaveBeenCalled();
  });

  it("creates no reservation when the hold has no deposit at all", async () => {
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(makeHold() as never);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(null);

    const result = await confirm({ depositRequired: true });

    expect(result).toMatchObject({ success: false, refusal: { kind: "payment_required" } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("creates one Confirmed reservation linked to the authorised deposit; a repeat creates none", async () => {
    const hold = makeHold();
    const create = vi.fn().mockResolvedValue(reservationRow(hold));
    const link = vi.fn();
    vi.mocked(prisma.reservationHold.findUnique)
      .mockResolvedValueOnce(hold as never)
      // The first confirm consumed the hold, so the repeat finds nothing.
      .mockResolvedValueOnce(null);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValue(makeDeposit("held") as never);
    vi.mocked(prisma.$transaction).mockImplementationOnce(
      async (fn: (tx: any) => Promise<unknown>) => fn(makeTx(create, link))
    );

    const first = await confirm({ depositRequired: true });
    const repeat = await confirm({ depositRequired: true });

    expect(first).toMatchObject({ success: true, reservation: { status: "CONFIRMED" } });
    expect(link).toHaveBeenCalledWith({
      where: { id: "dep-1", reservationId: null, status: "held" },
      // holdId is cleared: the hold row is deleted next, and the RLS policy needs each id it
      // carries to resolve to this venue.
      data: { reservationId: "res-1", holdId: null },
    });
    expect(repeat).toMatchObject({ success: false, refusal: { kind: "hold_not_found" } });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("refuses to link and aborts the transaction when the deposit is no longer held", async () => {
    const hold = makeHold();
    const create = vi.fn().mockResolvedValue(reservationRow(hold));
    const link = vi.fn();
    const holdDelete = vi.fn().mockResolvedValue(undefined);
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(makeDeposit("held") as never);
    vi.mocked(prisma.$transaction).mockImplementationOnce(
      async (fn: (tx: any) => Promise<unknown>) => {
        const tx = makeTx(create, link, holdDelete);
        link.mockResolvedValueOnce({ count: 0 });
        return fn(tx);
      }
    );

    await expect(confirm({ depositRequired: true })).rejects.toThrow(/dep-1/);
    expect(link).toHaveBeenCalledWith({
      where: { id: "dep-1", reservationId: null, status: "held" },
      data: { reservationId: "res-1", holdId: null },
    });
    expect(holdDelete).not.toHaveBeenCalled();
  });

  it("confirms as before when none is required and the hold has no deposit", async () => {
    const hold = makeHold();
    const create = vi.fn().mockResolvedValue(reservationRow(hold));
    const voidDeposit = vi.fn();
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.$transaction).mockImplementationOnce(
      async (fn: (tx: any) => Promise<unknown>) => fn(makeTx(create))
    );

    const result = await confirm({ voidDeposit });

    expect(result.success).toBe(true);
    expect(voidDeposit).not.toHaveBeenCalled();
  });

  it("links an authorised deposit even when the caller did not say one is required", async () => {
    const hold = makeHold();
    const create = vi.fn().mockResolvedValue(reservationRow(hold));
    const link = vi.fn();
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(makeDeposit("held") as never);
    vi.mocked(prisma.$transaction).mockImplementationOnce(
      async (fn: (tx: any) => Promise<unknown>) => fn(makeTx(create, link))
    );

    const result = await confirm();

    expect(result.success).toBe(true);
    expect(link).toHaveBeenCalledWith({
      where: { id: "dep-1", reservationId: null, status: "held" },
      // holdId is cleared: the hold row is deleted next, and the RLS policy needs each id it
      // carries to resolve to this venue.
      data: { reservationId: "res-1", holdId: null },
    });
  });

  it("voids a deposit that is not authorised, before the hold row (its only door) is deleted", async () => {
    const hold = makeHold();
    const create = vi.fn().mockResolvedValue(reservationRow(hold));
    const holdDelete = vi.fn().mockResolvedValue(undefined);
    const voidDeposit = vi.fn().mockResolvedValue(undefined);
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(makeDeposit("pending") as never);
    vi.mocked(prisma.$transaction).mockImplementationOnce(
      async (fn: (tx: any) => Promise<unknown>) => fn(makeTx(create, vi.fn(), holdDelete))
    );

    const result = await confirm({ voidDeposit });

    expect(result.success).toBe(true);
    expect(voidDeposit).toHaveBeenCalledWith("dep-1");
    expect(voidDeposit.mock.invocationCallOrder[0]).toBeLessThan(
      holdDelete.mock.invocationCallOrder[0]!
    );
  });

  it("voids the deposit when the re-check fails after authorisation (a new closure)", async () => {
    const hold = makeHold();
    const create = vi.fn();
    const voidDeposit = vi.fn().mockResolvedValue(undefined);
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(makeDeposit("held") as never);
    vi.mocked(judgeBooking).mockResolvedValue({
      kind: "rejected",
      rejection: { reason: "closed", message: "Closed" },
    } as never);
    const holdDelete = vi.fn().mockResolvedValue(undefined);
    vi.mocked(prisma.$transaction).mockImplementationOnce(
      async (fn: (tx: any) => Promise<unknown>) => fn(makeTx(create, vi.fn(), holdDelete))
    );

    const result = await confirm({ depositRequired: true, voidDeposit });

    expect(result.success).toBe(false);
    expect(create).not.toHaveBeenCalled();
    expect(voidDeposit).toHaveBeenCalledWith("dep-1");
    // Once the hold row is gone the deposit is invisible to its venue (RLS): void first.
    expect(voidDeposit.mock.invocationCallOrder[0]).toBeLessThan(
      holdDelete.mock.invocationCallOrder[0]!
    );
  });

  it("voids the deposit and creates no reservation when the hold expired before confirm", async () => {
    const hold = makeHold({ expiresAt: new Date(NOW.getTime() - 1000) });
    const create = vi.fn();
    const voidDeposit = vi.fn().mockResolvedValue(undefined);
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(makeDeposit("held") as never);
    const holdDelete = vi.fn().mockResolvedValue(undefined);
    vi.mocked(prisma.$transaction).mockImplementationOnce(
      async (fn: (tx: any) => Promise<unknown>) => fn(makeTx(create, vi.fn(), holdDelete))
    );

    const result = await confirm({ depositRequired: true, voidDeposit });

    expect(result).toMatchObject({ success: false, refusal: { kind: "hold_expired" } });
    expect(create).not.toHaveBeenCalled();
    expect(voidDeposit).toHaveBeenCalledWith("dep-1");
    expect(voidDeposit.mock.invocationCallOrder[0]).toBeLessThan(
      holdDelete.mock.invocationCallOrder[0]!
    );
  });

  it("refuses with payment_required on a public confirm when the hold carries a snapshotted upgradeFeeCents > 0 even if venue depositRequired is false (#12876)", async () => {
    const hold = makeHold({ upgradeFeeCents: 2000 });
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(null);

    const result = await confirm({ depositRequired: false });

    expect(result).toMatchObject({ success: false, refusal: { kind: "payment_required" } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("allows an 'Any table' hold (upgradeFeeCents: null) to confirm without payment on a deposits-off venue even if its table is priced (#12876)", async () => {
    const hold = makeHold({ upgradeFeeCents: null });
    const create = vi.fn().mockResolvedValue(reservationRow(hold));
    const holdDelete = vi.fn().mockResolvedValue(undefined);
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
    vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.$transaction).mockImplementationOnce(
      async (fn: (tx: any) => Promise<unknown>) => fn(makeTx(create, vi.fn(), holdDelete))
    );

    const result = await confirm({ depositRequired: false });

    expect(result.success).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
