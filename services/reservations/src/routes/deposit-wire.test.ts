import { describe, it, expect } from "vitest";
import { depositToWire } from "./deposit-wire.js";
import type { Deposit } from "../generated/prisma/index.js";

function makeDeposit(overrides: Partial<Deposit> = {}): Deposit {
  return {
    id: "dep-123",
    reservationId: "res-123",
    holdId: null,
    amountCents: 5000,
    currency: "usd",
    status: "pending",
    stripePaymentIntentId: null,
    stripeSetupIntentId: null,
    stripePaymentMethodId: null,
    stripeCustomerId: null,
    heldAt: null,
    appliedAt: null,
    refundedAt: null,
    forfeitedAt: null,
    forfeitOrigin: null,
    upgradeFeeCents: null,
    upgradeFeeChargedCents: null,
    upgradeFeeCheckedAt: null,
    refundOwedCents: null,
    refundSettledCents: null,
    refundRetriedAt: null,
    uncollectableAt: null,
    feeAmountCents: null,
    refundAmountCents: null,
    postCaptureRefundCents: null,
    createdAt: new Date("2026-01-25T00:00:00.000Z"),
    updatedAt: new Date("2026-01-25T00:00:00.000Z"),
    ...overrides,
  };
}

describe("depositToWire", () => {
  it("maps the allowlisted fields and formats timestamps as ISO strings", () => {
    const deposit = makeDeposit({
      stripePaymentIntentId: "pi_123",
      stripeCustomerId: "cus_123",
      status: "applied",
      heldAt: new Date("2026-01-25T01:00:00.000Z"),
      appliedAt: new Date("2026-01-25T02:00:00.000Z"),
      postCaptureRefundCents: 1500,
    });

    expect(depositToWire(deposit)).toEqual({
      id: "dep-123",
      reservationId: "res-123",
      amountCents: 5000,
      currency: "usd",
      status: "applied",
      stripePaymentIntentId: "pi_123",
      stripeCustomerId: "cus_123",
      heldAt: "2026-01-25T01:00:00.000Z",
      appliedAt: "2026-01-25T02:00:00.000Z",
      refundedAt: null,
      forfeitedAt: null,
      uncollectableAt: null,
      postCaptureRefundCents: 1500,
      refundOwedCents: null,
      refundSettledCents: null,
      createdAt: "2026-01-25T00:00:00.000Z",
      updatedAt: "2026-01-25T00:00:00.000Z",
    });
  });

  it("never puts the server-side-only fee, refund-replay or forfeit-origin fields on the wire", () => {
    const deposit = makeDeposit({
      feeAmountCents: 500,
      refundAmountCents: 4500,
      forfeitOrigin: "no_show",
    });

    const wire = depositToWire(deposit) as unknown as Record<string, unknown>;

    expect(wire).not.toHaveProperty("feeAmountCents");
    expect(wire).not.toHaveProperty("refundAmountCents");
    expect(wire).not.toHaveProperty("forfeitOrigin");
  });
});
