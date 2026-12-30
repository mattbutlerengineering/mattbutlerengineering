import { describe, expect, it, vi } from "vitest";
import { StripeOperationError } from "./stripe.js";
import {
  initiateGuestAgentDeposit,
  type GuestAgentDepositPorts,
  type InitiateGuestAgentDepositInput,
} from "./guest-agent-deposit.js";

const CHECKOUT_URL = "https://book.example.test/checkout?hold=hold_1";

function makePorts(overrides: Partial<GuestAgentDepositPorts> = {}): GuestAgentDepositPorts {
  return {
    findSavedPaymentMethod: vi.fn().mockResolvedValue({
      customerId: "cus_1",
      paymentMethodId: "pm_1",
    }),
    chargeOffSession: vi.fn().mockResolvedValue({ id: "pi_1", status: "requires_capture" }),
    cancelPaymentIntent: vi.fn().mockResolvedValue(undefined),
    checkoutUrl: vi.fn().mockReturnValue(CHECKOUT_URL),
    ...overrides,
  };
}

const baseInput: InitiateGuestAgentDepositInput = {
  venueId: "venue_1",
  guestId: "guest_1",
  holdId: "hold_1",
  sessionId: "session_1",
  amountCents: 5000,
  currency: "usd",
  maxDepositCents: 10_000,
};

describe("initiateGuestAgentDeposit", () => {
  it("needs nothing when no deposit is due", async () => {
    const ports = makePorts();
    const outcome = await initiateGuestAgentDeposit(ports, { ...baseInput, amountCents: 0 });
    expect(outcome).toEqual({ kind: "none" });
    expect(ports.chargeOffSession).not.toHaveBeenCalled();
  });

  it("takes nothing in a currency we do not charge (#15104)", async () => {
    const ports = makePorts();
    const outcome = await initiateGuestAgentDeposit(ports, { ...baseInput, currency: "kwd" });
    expect(outcome).toEqual({ kind: "none" });
    expect(ports.chargeOffSession).not.toHaveBeenCalled();
  });

  it("refuses a deposit above the mandate cap before any Stripe call", async () => {
    const ports = makePorts();
    const outcome = await initiateGuestAgentDeposit(ports, {
      ...baseInput,
      amountCents: 10_001,
    });
    expect(outcome).toMatchObject({ kind: "mandate_exceeded", code: "DEPOSIT_EXCEEDED" });
    expect(ports.findSavedPaymentMethod).not.toHaveBeenCalled();
    expect(ports.chargeOffSession).not.toHaveBeenCalled();
  });

  it("blocks any paid deposit when maxDepositCents is 0", async () => {
    const ports = makePorts();
    const outcome = await initiateGuestAgentDeposit(ports, {
      ...baseInput,
      amountCents: 1,
      maxDepositCents: 0,
    });
    expect(outcome.kind).toBe("mandate_exceeded");
    expect(ports.chargeOffSession).not.toHaveBeenCalled();
  });

  it("authorizes a saved venue-scoped payment method with manual capture", async () => {
    const ports = makePorts();
    const outcome = await initiateGuestAgentDeposit(ports, baseInput);
    expect(outcome).toEqual({
      kind: "authorized",
      paymentIntentId: "pi_1",
      customerId: "cus_1",
      paymentMethodId: "pm_1",
      amountCents: 5000,
    });
    expect(ports.findSavedPaymentMethod).toHaveBeenCalledWith("venue_1", "guest_1");
    expect(ports.chargeOffSession).toHaveBeenCalledWith(
      expect.objectContaining({
        amountCents: 5000,
        currency: "usd",
        customerId: "cus_1",
        paymentMethodId: "pm_1",
        captureMethod: "manual",
        idempotencyKey: "guest-agent-hold-hold_1:deposit:5000",
      })
    );
  });

  it("returns the hosted checkout link when no payment method is saved", async () => {
    const ports = makePorts({ findSavedPaymentMethod: vi.fn().mockResolvedValue(null) });
    const outcome = await initiateGuestAgentDeposit(ports, baseInput);
    expect(outcome).toEqual({
      kind: "checkout_required",
      reason: "no_saved_payment_method",
      checkoutUrl: CHECKOUT_URL,
    });
    expect(ports.chargeOffSession).not.toHaveBeenCalled();
    expect(ports.checkoutUrl).toHaveBeenCalledWith("venue_1", "hold_1", "session_1");
  });

  it("falls back to hosted checkout on requires_action and cancels the stray intent", async () => {
    const ports = makePorts({
      chargeOffSession: vi.fn().mockResolvedValue({ id: "pi_3ds", status: "requires_action" }),
    });
    const outcome = await initiateGuestAgentDeposit(ports, baseInput);
    expect(outcome).toEqual({
      kind: "checkout_required",
      reason: "requires_action",
      checkoutUrl: CHECKOUT_URL,
    });
    expect(ports.cancelPaymentIntent).toHaveBeenCalledWith(
      "pi_3ds",
      "guest-agent-hold-hold_1:void"
    );
  });

  it("falls back to hosted checkout when Stripe throws authentication_required", async () => {
    const ports = makePorts({
      chargeOffSession: vi
        .fn()
        .mockRejectedValue(
          new StripeOperationError(
            { message: "auth needed", code: "authentication_required" },
            "StripeCardError",
            false
          )
        ),
    });
    const outcome = await initiateGuestAgentDeposit(ports, baseInput);
    expect(outcome).toMatchObject({ kind: "checkout_required", reason: "requires_action" });
  });

  it("rethrows unexpected Stripe failures instead of faking a checkout", async () => {
    const ports = makePorts({
      chargeOffSession: vi
        .fn()
        .mockRejectedValue(new StripeOperationError(new Error("down"), "StripeAPIError", false)),
    });
    await expect(initiateGuestAgentDeposit(ports, baseInput)).rejects.toThrow("down");
  });

  it("reports checkout_unavailable when no hosted checkout is configured", async () => {
    const ports = makePorts({
      findSavedPaymentMethod: vi.fn().mockResolvedValue(null),
      checkoutUrl: vi.fn().mockReturnValue(null),
    });
    const outcome = await initiateGuestAgentDeposit(ports, baseInput);
    expect(outcome).toEqual({ kind: "checkout_unavailable" });
  });
});
