import { describe, it, expect, vi, beforeEach } from "vitest";

// Releasing the deposit of a hold that will never become a reservation (ADR-040, #10479).
const { mockDepositDb } = vi.hoisted(() => ({
  mockDepositDb: { deleteMany: vi.fn() },
}));

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({ prisma: { deposit: mockDepositDb } });
});

import { createHoldDepositVoider } from "./hold-deposit.js";
import { StripeOperationError } from "./stripe.js";
import { getCurrentVenueId } from "./venue-context-store.js";
import type { Deposit } from "../generated/prisma/index.js";

const deposit = (overrides: Partial<Deposit> = {}) =>
  ({
    id: "dep-1",
    holdId: "hold-1",
    reservationId: null,
    status: "pending",
    stripePaymentIntentId: "pi_1",
    ...overrides,
  }) as Deposit;

describe("createHoldDepositVoider", () => {
  const deposits = { getById: vi.fn(), getByHoldId: vi.fn(), refund: vi.fn() };
  const payments = {
    cancelPaymentIntent: vi.fn(),
    cancelSetupIntent: vi.fn(),
    retrievePaymentIntent: vi.fn(),
  };
  const logger = { warn: vi.fn() };
  const voider = createHoldDepositVoider({
    deposits: deposits as never,
    payments: payments as never,
    logger,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    payments.cancelPaymentIntent.mockResolvedValue(undefined);
    payments.cancelSetupIntent.mockResolvedValue(undefined);
    mockDepositDb.deleteMany.mockResolvedValue({ count: 1 });
  });

  it("cancels the intent of an authorised deposit through refund, capturing nothing", async () => {
    deposits.getById.mockResolvedValueOnce(deposit({ status: "held" }));

    await voider.voidDeposit("dep-1");

    expect(deposits.refund).toHaveBeenCalledWith("dep-1", { onlyUnlinked: true });
    expect(payments.cancelPaymentIntent).not.toHaveBeenCalled();
  });

  it("cancels the intent of an unpaid deposit and drops the row", async () => {
    deposits.getById.mockResolvedValueOnce(deposit({ status: "pending" }));

    await voider.voidDeposit("dep-1");

    expect(payments.cancelPaymentIntent).toHaveBeenCalledWith("pi_1", "dep-1:void");
    expect(mockDepositDb.deleteMany).toHaveBeenCalledWith({
      where: { id: "dep-1", status: "pending", reservationId: null },
    });
  });

  it("leaves a deposit that already belongs to a reservation alone", async () => {
    deposits.getById.mockResolvedValueOnce(deposit({ status: "held", reservationId: "res-1" }));

    await voider.voidDeposit("dep-1");

    expect(deposits.refund).not.toHaveBeenCalled();
    expect(payments.cancelPaymentIntent).not.toHaveBeenCalled();
    expect(mockDepositDb.deleteMany).not.toHaveBeenCalled();
  });

  it("releases each expiring hold's deposit in its own venue, and carries on past a failure", async () => {
    const venues: (string | null)[] = [];
    deposits.getByHoldId
      .mockImplementationOnce(async () => {
        venues.push(getCurrentVenueId());
        throw new Error("stripe down");
      })
      .mockImplementationOnce(async () => {
        venues.push(getCurrentVenueId());
        return deposit({ id: "dep-2", holdId: "hold-2" });
      });
    deposits.getById.mockResolvedValueOnce(deposit({ id: "dep-2", holdId: "hold-2" }));

    const released = await voider.onHoldsExpiring([
      { id: "hold-1", venueId: "venue-1" },
      { id: "hold-2", venueId: "venue-2" },
    ]);

    expect(venues).toEqual(["venue-1", "venue-2"]);
    // Only the hold whose deposit was released may be deleted: the other one's deposit is
    // visible to its venue only through its hold row.
    expect(released).toEqual(["hold-2"]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(payments.cancelPaymentIntent).toHaveBeenCalledWith("pi_1", "dep-2:void");
  });

  // The row says refunded before Stripe has answered, and deleting the hold is final (#15308).
  it("keeps the hold of a refunded deposit until Stripe agrees it is released", async () => {
    deposits.getByHoldId.mockResolvedValue(deposit({ status: "refunded" }));
    deposits.getById.mockResolvedValue(deposit({ status: "refunded" }));
    const sweep = () => voider.onHoldsExpiring([{ id: "hold-1", venueId: "venue-1" }]);

    payments.retrievePaymentIntent.mockResolvedValue({ status: "requires_capture" });
    payments.cancelPaymentIntent.mockRejectedValueOnce(new Error("Stripe is down"));
    expect(await sweep()).toEqual([]);

    expect(await sweep()).toEqual(["hold-1"]);
    expect(payments.cancelPaymentIntent).toHaveBeenLastCalledWith("pi_1", "dep-1:void");

    // Another request's cancel landed first.
    payments.retrievePaymentIntent
      .mockResolvedValueOnce({ status: "requires_capture" })
      .mockResolvedValueOnce({ status: "canceled" });
    payments.cancelPaymentIntent.mockRejectedValueOnce(
      new StripeOperationError(
        { code: "payment_intent_unexpected_state" },
        "StripeInvalidRequestError",
        false
      )
    );
    expect(await sweep()).toEqual(["hold-1"]);

    payments.cancelPaymentIntent.mockClear();
    payments.retrievePaymentIntent.mockResolvedValue({ status: "canceled" });
    expect(await sweep()).toEqual(["hold-1"]);
    expect(payments.cancelPaymentIntent).not.toHaveBeenCalled();
  });

  it("treats a payment as released when Stripe has lost it, but not when Stripe cannot say", async () => {
    deposits.getByHoldId.mockResolvedValue(deposit({ status: "refunded" }));
    deposits.getById.mockResolvedValue(deposit({ status: "refunded" }));
    const sweep = () => voider.onHoldsExpiring([{ id: "hold-1", venueId: "venue-1" }]);
    const stripeError = (code: string) =>
      new StripeOperationError({ code }, "StripeInvalidRequestError", false);

    payments.retrievePaymentIntent.mockRejectedValueOnce(stripeError("lock_timeout"));
    expect(await sweep()).toEqual([]);

    // The cancel is refused and the payment is still there.
    payments.retrievePaymentIntent.mockResolvedValue({ status: "requires_capture" });
    payments.cancelPaymentIntent.mockRejectedValueOnce(
      stripeError("payment_intent_unexpected_state")
    );
    expect(await sweep()).toEqual([]);

    payments.retrievePaymentIntent.mockRejectedValueOnce(stripeError("resource_missing"));
    expect(await sweep()).toEqual(["hold-1"]);
  });

  it("does nothing for an expiring hold that has no deposit", async () => {
    deposits.getByHoldId.mockResolvedValueOnce(null);

    const released = await voider.onHoldsExpiring([{ id: "hold-1", venueId: "venue-1" }]);

    expect(released).toEqual(["hold-1"]);
    expect(payments.cancelPaymentIntent).not.toHaveBeenCalled();
    expect(deposits.refund).not.toHaveBeenCalled();
  });

  it("cancels a pending SetupIntent and drops the row when voiding an advance hold deposit (#12870)", async () => {
    deposits.getById.mockResolvedValueOnce(
      deposit({
        status: "pending",
        stripePaymentIntentId: null,
        stripeSetupIntentId: "seti_1",
      })
    );

    await voider.voidDeposit("dep-1");

    expect(payments.cancelSetupIntent).toHaveBeenCalledWith("seti_1", "dep-1:void");
    expect(payments.cancelPaymentIntent).not.toHaveBeenCalled();
    expect(mockDepositDb.deleteMany).toHaveBeenCalledWith({
      where: { id: "dep-1", status: "pending", reservationId: null },
    });
  });

  it("drops a pending SetupIntent deposit when Stripe reports setup_intent_unexpected_state", async () => {
    deposits.getById.mockResolvedValueOnce(
      deposit({
        status: "pending",
        stripePaymentIntentId: null,
        stripeSetupIntentId: "seti_succeeded",
      })
    );
    payments.cancelSetupIntent.mockRejectedValueOnce(
      new StripeOperationError(
        { code: "setup_intent_unexpected_state", message: "already succeeded" },
        "StripeInvalidRequestError",
        false
      )
    );

    await voider.voidDeposit("dep-1");

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(mockDepositDb.deleteMany).toHaveBeenCalledWith({
      where: { id: "dep-1", status: "pending", reservationId: null },
    });
  });

  it("no-ops when held refund loses CAS because confirmHold linked a reservation", async () => {
    const { DepositConcurrentUpdateError } = await import("./deposit.js");
    deposits.getById
      .mockResolvedValueOnce(deposit({ status: "held", reservationId: null }))
      .mockResolvedValueOnce(deposit({ status: "held", reservationId: "res-1" }));
    deposits.refund.mockRejectedValueOnce(new DepositConcurrentUpdateError("dep-1", "refund"));

    await expect(voider.voidDeposit("dep-1")).resolves.toBeUndefined();
  });
});
