import { describe, expect, it, vi } from "vitest";
import { depositsStayingWithEvent, keepEventDeposits } from "./closure-event-deposits.js";

const VENUE = "venue-1";
const paid = {
  id: "dep-1",
  status: "applied",
  amountCents: 50_000,
  refundAmountCents: null,
  postCaptureRefundCents: 0,
  stripePaymentIntentId: "pi_1",
  stripeSetupIntentId: null,
};
const savedCard = {
  ...paid,
  status: "held",
  stripePaymentIntentId: null,
  stripeSetupIntentId: "seti_1",
};

interface Table {
  readonly id: string;
  readonly status: string;
  readonly deposit?: typeof paid | typeof savedCard;
}

/** Runs a closure that cancels `going` against one event's `tables`. */
async function close(tables: readonly Table[], going: readonly string[]) {
  const move = vi.fn().mockResolvedValue({ id: "dep-1" });
  const rows = tables.map(({ deposit = null, ...table }) => ({
    ...table,
    eventId: "event-1",
    deposit,
  }));
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    deposit: { update: move },
    reservation: {
      findMany: vi.fn(({ where }: { where: { id?: { in: string[] } } }) =>
        Promise.resolve(rows.filter((row) => !where.id || where.id.in.includes(row.id)))
      ),
    },
  } as unknown as Parameters<typeof keepEventDeposits>[0];
  const outcomes = await keepEventDeposits(
    tx,
    VENUE,
    going.map((reservationId) => ({
      venueId: VENUE,
      closureId: "closure-1",
      reservationId,
      action: "cancel",
      refund: "pending",
      refundCents: 1,
    }))
  );
  const movedTo = move.mock.calls.map(([call]) => call.data.reservationId);
  return {
    movedTo,
    refunds: outcomes.map((o) => [o.reservationId, o.refund, o.refundCents]),
  };
}

describe("keepEventDeposits (#14701)", () => {
  it("moves the deposit to a confirmed table before a completed one", async () => {
    const result = await close(
      [
        { id: "a", status: "CONFIRMED", deposit: paid },
        { id: "b", status: "COMPLETED" },
        { id: "c", status: "CONFIRMED" },
      ],
      ["a"]
    );
    expect(result).toEqual({ movedTo: ["c"], refunds: [["a", "none", null]] });
  });

  it("keeps the deposit with a completed table when that is all that stays", async () => {
    const result = await close(
      [
        { id: "a", status: "CONFIRMED", deposit: paid },
        { id: "b", status: "COMPLETED" },
      ],
      ["a"]
    );
    expect(result).toEqual({ movedTo: ["b"], refunds: [["a", "none", null]] });
  });

  it("refunds once when the only other table is already cancelled", async () => {
    const result = await close(
      [
        { id: "a", status: "CONFIRMED", deposit: paid },
        { id: "b", status: "CANCELLED" },
      ],
      ["a"]
    );
    expect(result).toEqual({ movedTo: [], refunds: [["a", "pending", 50_000]] });
  });

  it("leaves the deposit where it is when only other tables go", async () => {
    const result = await close(
      [
        { id: "a", status: "CONFIRMED", deposit: paid },
        { id: "b", status: "CONFIRMED" },
      ],
      ["b"]
    );
    expect(result).toEqual({ movedTo: [], refunds: [["b", "none", null]] });
  });

  it("releases a saved card with no money to give back", async () => {
    const result = await close([{ id: "a", status: "CONFIRMED", deposit: savedCard }], ["a"]);
    expect(result).toEqual({ movedTo: [], refunds: [["a", "pending", null]] });
  });

  it("does not touch bookings that belong to no event, or that are not cancelled", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const tx = { reservation: { findMany } } as unknown as Parameters<typeof keepEventDeposits>[0];
    const row = {
      venueId: VENUE,
      closureId: "closure-1",
      reservationId: "r",
      refund: "pending" as const,
    };
    const cancelled = [{ ...row, action: "cancel" as const }];
    const kept = [{ ...row, action: "keep_notify" as const }];
    expect(await keepEventDeposits(tx, VENUE, cancelled)).toBe(cancelled);
    expect(await keepEventDeposits(tx, VENUE, kept)).toBe(kept);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});

describe("depositsStayingWithEvent (#14701)", () => {
  const staying = (events: readonly string[]) =>
    ({
      reservation: {
        findMany: vi.fn().mockResolvedValue(events.map((eventId) => ({ eventId }))),
      },
    }) as unknown as Parameters<typeof depositsStayingWithEvent>[0];

  it("names the affected tables whose event goes on", async () => {
    const holders = [
      { id: "a", eventId: "event-1" },
      { id: "b", eventId: "event-2" },
      { id: "c", eventId: null },
    ];
    const kept = await depositsStayingWithEvent(
      staying(["event-1"]),
      VENUE,
      holders,
      new Set(["a", "b", "c"])
    );
    expect([...kept]).toEqual(["a"]);
  });

  it("asks nothing when no affected booking belongs to an event", async () => {
    const kept = await depositsStayingWithEvent(
      staying(["event-1"]),
      VENUE,
      [{ id: "a", eventId: "event-1" }],
      new Set(["other"])
    );
    expect(kept.size).toBe(0);
  });
});
