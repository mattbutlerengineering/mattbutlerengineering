import { describe, it, expect } from "vitest";
import {
  fromStripeAmount,
  ownRefundAmount,
  refundedAppAmount,
  toStripeAmount,
  toStripeRefund,
} from "./stripe-amount.js";

describe("toStripeAmount / fromStripeAmount", () => {
  it("passes a two-decimal currency through unchanged", () => {
    expect(toStripeAmount(2500, "usd")).toBe(2500);
    expect(fromStripeAmount(2500, "usd")).toBe(2500);
  });

  it("passes a Stripe zero-decimal currency through unchanged (#15019)", () => {
    expect(toStripeAmount(1500, "jpy")).toBe(1500);
    expect(fromStripeAmount(1500, "jpy")).toBe(1500);
  });

  it("passes a Stripe three-decimal currency through unchanged (#15104)", () => {
    expect(toStripeAmount(2500, "bhd")).toBe(2500);
    expect(fromStripeAmount(2500, "bhd")).toBe(2500);
  });

  it("scales a currency the app holds whole but Stripe takes in cents (#15019)", () => {
    // The app holds HUF, COP and IDR with zero decimals (Intl), but Stripe still
    // takes two: HUF 25 must reach Stripe as 2500, not 25.
    expect(toStripeAmount(25, "huf")).toBe(2500);
    expect(toStripeAmount(25, "cop")).toBe(2500);
    expect(toStripeAmount(25, "idr")).toBe(2500);
    expect(fromStripeAmount(2500, "huf")).toBe(25);
  });

  it("throws rather than silently pass through an amount with no currency", () => {
    expect(() => toStripeAmount(100, undefined)).toThrow();
    expect(() => fromStripeAmount(100, undefined)).toThrow();
  });
});

describe("refundedAppAmount", () => {
  it("rounds a one-to-one currency's refund to the nearest app unit", () => {
    expect(refundedAppAmount(2550, "usd")).toBe(2550);
  });

  it("rounds a fractional dashboard refund down, never up (#15105)", () => {
    // A HUF dashboard refund of 1.40 forints reaches the webhook as Stripe
    // cents (140). Rounding up would hand back money the guest never paid.
    expect(refundedAppAmount(140, "huf")).toBe(1);
    expect(refundedAppAmount(160, "huf")).toBe(1);
  });
});

describe("ownRefundAmount", () => {
  it("rounds a one-to-one currency's own refund to the nearest app unit", () => {
    expect(ownRefundAmount(2550, "usd")).toBe(2550);
  });

  it("rounds its own refund up, so a retry never re-asks for money already sent", () => {
    expect(ownRefundAmount(150, "huf")).toBe(2);
  });
});

describe("toStripeRefund", () => {
  it("asks for the full amount when the charge has enough left", () => {
    const charge = { amount_captured: 5000, amount_refunded: 0 };
    expect(toStripeRefund(2500, "usd", charge)).toBe(2500);
  });

  it("sends what remains when a fractional refund already took the rest (#15079/#15130)", () => {
    // HUF scale is 100. A prior fractional refund left 1 stripe cent on the
    // charge; asking for a whole app unit (100) overshoots by less than one
    // app unit, so Stripe gets exactly what is left.
    const charge = { amount_captured: 100, amount_refunded: 99 };
    expect(toStripeRefund(1, "huf", charge)).toBe(1);
  });

  it("leaves a real overdraw unchanged for Stripe to reject", () => {
    // Asking for far more than remains is not a rounding gap: it must reach
    // Stripe unchanged so Stripe's own error surfaces.
    const charge = { amount_captured: 100, amount_refunded: 0 };
    expect(toStripeRefund(500, "usd", charge)).toBe(500);
  });
});
