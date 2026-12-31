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

  describe("releasing a deposit the booking does not take (#15308)", () => {
    const EXPIRED = { expiresAt: new Date(NOW.getTime() - 1000) };
    /** What happened, in order: the slot transaction, the release, the hold row going. */
    let steps: string[];
    const voidDeposit = vi.fn();
    const create = vi.fn();

    function arrange(status: string, overrides: Record<string, unknown> = {}) {
      const hold = makeHold(overrides);
      create.mockResolvedValue(reservationRow(hold));
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      vi.mocked(prisma.deposit.findUnique).mockResolvedValueOnce(makeDeposit(status) as never);
      const deleteHold = async () => void steps.push("hold deleted");
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          steps.push("begin");
          const tx = makeTx(create, vi.fn(), vi.fn(deleteHold));
          const updateMany = vi.fn(async ({ where, data }) => {
            expect(where).toEqual({ id: "hold-1", expiresAt: { gt: NOW } });
            expect(data).toEqual({ expiresAt: NOW });
            if (hold.expiresAt > NOW) steps.push("hold ended");
          });
          const result = await fn({
            ...tx,
            reservationHold: { ...tx.reservationHold, updateMany },
          });
          steps.push("commit");
          return result;
        }
      );
    }

    const refuseSlot = () =>
      vi.mocked(judgeBooking).mockResolvedValue({
        kind: "rejected",
        rejection: { reason: "closed", message: "Closed" },
      } as never);

    beforeEach(() => {
      steps = [];
      create.mockReset();
      voidDeposit.mockReset().mockImplementation(async () => void steps.push("released"));
    });

    it("releases one that was never authorised before taking the slot's locks", async () => {
      arrange("pending");

      expect((await confirm({ voidDeposit })).success).toBe(true);

      expect(voidDeposit).toHaveBeenCalledWith("dep-1");
      expect(steps).toEqual(["released", "begin", "hold deleted", "commit"]);
    });

    // The deposit can be read only through its hold (RLS), so the hold is ended, not deleted: the
    // expiry sweep deletes it once the release is certain.
    it.each([
      ["a new closure", {}, { kind: "gate_rejected" }, ["begin", "hold ended", "commit"]],
      ["an expired hold", EXPIRED, { kind: "hold_expired" }, ["begin", "commit"]],
    ])(
      "after %s, releases an authorised one once the locks are gone",
      async (_, hold, refusal, transaction) => {
        arrange("held", hold);
        refuseSlot();

        const result = await confirm({ depositRequired: true, voidDeposit });

        expect(result).toMatchObject({ success: false, refusal });
        expect(create).not.toHaveBeenCalled();
        expect(voidDeposit).toHaveBeenCalledWith("dep-1");
        expect(steps).toEqual([...transaction, "released"]);
      }
    );

    // A twin's refusal finds the row refunded while Stripe may still be answering the first one.
    it("does not delete the hold of a deposit that another request is releasing", async () => {
      arrange("refunded");
      refuseSlot();

      expect((await confirm({ voidDeposit })).success).toBe(false);

      expect(steps).toEqual(["released", "begin", "hold ended", "commit"]);
    });

    it("still answers with the refusal when the release fails", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      arrange("held");
      refuseSlot();
      voidDeposit.mockRejectedValue(new Error("Stripe is down"));

      const result = await confirm({ depositRequired: true, voidDeposit });

      expect(result).toMatchObject({ success: false, refusal: { kind: "gate_rejected" } });
      expect(steps).toEqual(["begin", "hold ended", "commit"]);
      expect(warn).toHaveBeenCalledOnce();
      warn.mockRestore();
    });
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
