import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";

const { mockDepositDb, mockGuestDb, mockEventDb } = vi.hoisted(() => ({
  mockEventDb: { create: vi.fn() },
  mockDepositDb: {
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  mockGuestDb: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
}));

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      deposit: mockDepositDb,
      guest: mockGuestDb,
      reservationEvent: mockEventDb,
    },
  });
});

// Deposit CAS writes run in a venue-scoped transaction; this suite asserts the
// state machine and event rows, not RLS (see rls-route-sweep.integration.test.ts).
vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));

import {
  DepositService,
  calculateDepositAmount,
  shouldUseSetupIntent,
  SETUP_INTENT_THRESHOLD_MS,
  setDepositServiceLogger,
  DepositCaptureAmbiguousError,
  DepositConcurrentUpdateError,
  DepositAlreadyCapturedError,
  DepositRefundLegIncompleteError,
  DepositWrittenOffUncollectableError,
} from "./deposit.js";
import { StripeOperationError } from "./stripe.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { quoteDeposit } from "@mbe/cancellation-policy";
import type { Deposit } from "../generated/prisma/index.js";
import type { DepositType } from "@mbe/cancellation-policy";

/**
 * Inline typed fake for the `StripePort` seam DepositService is injected
 * with. No `vi.mock("stripe")` needed — DepositService never touches the
 * Stripe SDK directly, so tests assert on this fake's calls instead of
 * module-level SDK mocks.
 */
function createMockStripe() {
  return {
    cancelPaymentIntent: vi.fn(),
    capturePaymentIntent: vi.fn(),
    chargeOffSession: vi.fn(),
    createPartialRefund: vi.fn(),
    createCustomer: vi.fn(),
    retrievePaymentIntent: vi.fn(),
    findDepositRefund: vi.fn(),
    getChargeAmounts: vi.fn(),
    countFailedDepositRefunds: vi.fn(async () => 0),
  };
}

type VenueDepositConfig = { depositType: DepositType | null; depositAmountCents: number | null };

function makeVenueDepositConfig(overrides: Partial<VenueDepositConfig> = {}): VenueDepositConfig {
  return {
    depositType: "flat",
    depositAmountCents: 5000,
    ...overrides,
  };
}

/** Well past `verifyCaptureCompleted`'s 5-minute rollback safety window (#5744 MEDIUM-A). */
const BEYOND_ROLLBACK_SAFETY_WINDOW = new Date(Date.now() - 10 * 60 * 1000);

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
    uncollectableAt: null,
    feeAmountCents: null,
    refundAmountCents: null,
    postCaptureRefundCents: null,
    refundOwedCents: null,
    refundSettledCents: null,
    refundRetriedAt: null,
    createdAt: new Date("2026-01-25T00:00:00.000Z"),
    updatedAt: new Date("2026-01-25T00:00:00.000Z"),
    ...overrides,
  };
}

describe("DepositService", () => {
  let depositService: DepositService;
  let mockStripe: ReturnType<typeof createMockStripe>;
  const mockLogger = { error: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    mockDepositDb.findUniqueOrThrow.mockResolvedValue({ reservationId: "res-123" });
    mockStripe = createMockStripe();
    depositService = new DepositService(mockStripe);
    setDepositServiceLogger(mockLogger);
  });

  describe("create", () => {
    it("creates a deposit record in pending state with the payment intent already set", async () => {
      const mockDeposit = makeDeposit({ stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.create.mockResolvedValueOnce(mockDeposit);

      const result = await depositService.create({
        reservationId: "res-123",
        amountCents: 5000,
        currency: "usd",
        stripePaymentIntentId: "pi_test_123",
      });

      // The PaymentIntent id must be written in the single atomic create — no
      // follow-up linkPaymentIntent write that could leave the row orphaned.
      expect(mockDepositDb.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            reservationId: "res-123",
            amountCents: 5000,
            currency: "usd",
            status: "pending",
            stripePaymentIntentId: "pi_test_123",
          }),
        })
      );
      expect(result.status).toBe("pending");
      expect(result.stripePaymentIntentId).toBe("pi_test_123");
    });

    it("defaults the currency to usd when none is given", async () => {
      mockDepositDb.create.mockResolvedValueOnce(makeDeposit());

      await depositService.create({ reservationId: "res-123", amountCents: 5000 });

      expect(mockDepositDb.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ currency: "usd" }) })
      );
    });

    it("keeps an explicit currency instead of the usd default", async () => {
      mockDepositDb.create.mockResolvedValueOnce(makeDeposit({ currency: "gbp" }));

      await depositService.create({
        reservationId: "res-123",
        amountCents: 5000,
        currency: "gbp",
      });

      expect(mockDepositDb.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ currency: "gbp" }) })
      );
    });

    it("writes the optional stripeCustomerId atomically when provided", async () => {
      const mockDeposit = makeDeposit({
        stripePaymentIntentId: "pi_test_123",
        stripeCustomerId: "cus_test_123",
      });
      mockDepositDb.create.mockResolvedValueOnce(mockDeposit);

      await depositService.create({
        reservationId: "res-123",
        amountCents: 5000,
        stripePaymentIntentId: "pi_test_123",
        stripeCustomerId: "cus_test_123",
      });

      expect(mockDepositDb.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            stripePaymentIntentId: "pi_test_123",
            stripeCustomerId: "cus_test_123",
          }),
        })
      );
    });
  });

  describe("getById", () => {
    it("returns deposit by id", async () => {
      const mockDeposit = makeDeposit();
      mockDepositDb.findUnique.mockResolvedValueOnce(mockDeposit);

      const result = await depositService.getById("dep-123");

      expect(mockDepositDb.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: "dep-123" } })
      );
      expect(result).toEqual(mockDeposit);
    });

    it("returns null when deposit not found", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(null);

      const result = await depositService.getById("dep-not-found");
      expect(result).toBeNull();
    });
  });

  describe("getByReservationId", () => {
    it("returns deposit by reservation id", async () => {
      const mockDeposit = makeDeposit();
      mockDepositDb.findUnique.mockResolvedValueOnce(mockDeposit);

      const result = await depositService.getByReservationId("res-123");
      expect(result).toEqual(mockDeposit);
    });
  });

  describe("hold (pending -> held)", () => {
    it("updates deposit to held via a pending-guarded CAS and returns true", async () => {
      const pendingDeposit = makeDeposit({ status: "pending" });
      mockDepositDb.findUnique.mockResolvedValueOnce(pendingDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await depositService.hold("dep-123", "pi_test_123");

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep-123", status: "pending" },
          data: expect.objectContaining({
            status: "held",
            stripePaymentIntentId: "pi_test_123",
            heldAt: expect.any(Date),
          }),
        })
      );
      expect(result).toBe(true);
    });

    it("returns false without re-transitioning when the CAS races (updateMany returns count 0)", async () => {
      // A concurrent call (e.g. a retried Stripe webhook delivery) already
      // moved the row off `pending` between our read and our write.
      const pendingDeposit = makeDeposit({ status: "pending" });
      mockDepositDb.findUnique.mockResolvedValueOnce(pendingDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 }); // lost the race

      const result = await depositService.hold("dep-123", "pi_test_123");

      expect(result).toBe(false);
    });

    it("calling hold() twice does not re-transition the second call (idempotent)", async () => {
      const pendingDeposit = makeDeposit({ status: "pending" });
      mockDepositDb.findUnique.mockResolvedValueOnce(pendingDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      const firstResult = await depositService.hold("dep-123", "pi_test_123");

      // Second call observes the deposit already `held` — transitionDeposit
      // rejects it before ever reaching the CAS.
      const heldDeposit = makeDeposit({ status: "held" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);

      expect(firstResult).toBe(true);
      await expect(depositService.hold("dep-123", "pi_test_123")).rejects.toThrow(
        /invalid.*transition|cannot transition/i
      );
      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(1);
    });

    it("throws if deposit is not in pending state", async () => {
      const heldDeposit = makeDeposit({ status: "held" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);

      await expect(depositService.hold("dep-123", "pi_test_123")).rejects.toThrow(
        /invalid.*transition|cannot transition/i
      );
    });

    it("throws if deposit not found", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(null);

      await expect(depositService.hold("dep-not-found", "pi_test_123")).rejects.toThrow(
        /not found/i
      );
    });
  });

  describe("apply (held -> applied)", () => {
    it("transitions held deposit to applied", async () => {
      const heldDeposit = makeDeposit({
        status: "held",
        stripePaymentIntentId: "pi_test_123",
      });
      const appliedDeposit = makeDeposit({
        status: "applied",
        stripePaymentIntentId: "pi_test_123",
        appliedAt: new Date(),
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(appliedDeposit);
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      const result = await depositService.apply("dep-123");

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep-123", status: "held" },
          data: expect.objectContaining({
            status: "applied",
            appliedAt: expect.any(Date),
          }),
        })
      );
      expect(result.status).toBe("applied");
    });

    it("throws if deposit not in held state", async () => {
      const pendingDeposit = makeDeposit({ status: "pending" });
      mockDepositDb.findUnique.mockResolvedValueOnce(pendingDeposit);

      await expect(depositService.apply("dep-123")).rejects.toThrow(
        /invalid.*transition|cannot transition/i
      );
    });

    it("throws a conflict error if the CAS races (updateMany returns count 0) without calling Stripe", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 }); // lost the race

      await expect(depositService.apply("dep-123")).rejects.toThrow(
        /conflict|lost.*race|concurrent/i
      );
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
    });

    it("passes an idempotency key keyed on depositId + action to Stripe", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "applied" }));
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      await depositService.apply("dep-123");

      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledWith("pi_test_123", "dep-123:apply");
    });

    it("updates DB to applied before calling Stripe (DB-first ordering)", async () => {
      const order: string[] = [];
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockImplementationOnce(async () => {
        order.push("db");
        return { count: 1 };
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "applied" }));
      mockStripe.capturePaymentIntent.mockImplementationOnce(async () => {
        order.push("stripe");
        return { id: "pi_test_123", status: "succeeded" };
      });

      await depositService.apply("dep-123");

      expect(order).toEqual(["db", "stripe"]);
    });

    it("rolls back DB to held when Stripe capture fails with an error proving no capture happened (#5722 M2)", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "applied", appliedAt: new Date() })
      );
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new StripeOperationError(new Error("stripe boom"), "StripeInvalidRequestError", false)
      );
      // An error that proves no capture happened, verified via retrieve as
      // still requires_capture: safe to roll back.
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      await expect(depositService.apply("dep-123")).rejects.toThrow(/stripe boom/);

      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(2);
      expect(mockDepositDb.updateMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { id: "dep-123", status: "applied" },
          data: expect.objectContaining({ status: "held", appliedAt: null }),
        })
      );
    });

    it("does NOT roll back when an ambiguous capture error verifies as already captured (money moved)", async () => {
      // A connection error/timeout on the capture call is ambiguous — Stripe
      // may have processed it before the response was lost. Rolling back to
      // `held` here would strand the row claiming no capture happened while
      // the card was actually charged (#5719 item 4).
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "applied", appliedAt: new Date() })
      );
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(new Error("timeout"));
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      await expect(depositService.apply("dep-123")).rejects.toThrow(/timeout/);

      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(1);
    });

    it("verifies a non-retriable Stripe decline via retrieve before rolling back — never trusts isRetriable alone (#5719 H2)", async () => {
      // A non-retriable classification does not by itself prove the capture
      // never reached Stripe (e.g. an auth/config error never reaches the
      // card network at all) — always ask Stripe for the ground truth.
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "applied", appliedAt: new Date() })
      );
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new StripeOperationError(new Error("card declined"), "StripeCardError", false)
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      await expect(depositService.apply("dep-123")).rejects.toThrow(/card declined/);

      expect(mockStripe.retrievePaymentIntent).toHaveBeenCalledWith("pi_test_123");
      expect(mockDepositDb.updateMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { id: "dep-123", status: "applied" },
          data: expect.objectContaining({ status: "held", appliedAt: null }),
        })
      );
    });

    it("writes the deposit off as uncollectable when Stripe confirms the authorization was canceled (#5719 H2)", async () => {
      // A dead (auto-canceled/expired) authorization is never coming back —
      // rolling back to `held` would make it look retryable when it isn't.
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "applied", appliedAt: new Date() })
      );
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new StripeOperationError(new Error("stripe boom"), "StripeInvalidRequestError", false)
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "canceled",
      });

      await expect(depositService.apply("dep-123")).rejects.toThrow(/stripe boom/);

      expect(mockDepositDb.updateMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { id: "dep-123", status: "applied" },
          data: expect.objectContaining({
            status: "uncollectable",
            uncollectableAt: expect.any(Date),
            appliedAt: null,
          }),
        })
      );
    });

    it("surfaces the original capture error, untouched, when the verification retrieve itself fails (#5719 M1)", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "applied", appliedAt: new Date() })
      );
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(new Error("stripe boom"));
      mockStripe.retrievePaymentIntent.mockRejectedValueOnce(new Error("retrieve also boom"));

      await expect(depositService.apply("dep-123")).rejects.toThrow(/stripe boom/);

      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(1);
    });

    it("surfaces the original Stripe error when the rollback DB write also fails", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "applied", appliedAt: new Date() })
      );
      mockDepositDb.updateMany.mockRejectedValueOnce(new Error("db down")); // rollback write fails
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new StripeOperationError(new Error("stripe boom"), "StripeInvalidRequestError", false)
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      // The caller must see the original Stripe failure, not the rollback DB error.
      await expect(depositService.apply("dep-123")).rejects.toThrow(/stripe boom/);
    });

    it("does NOT roll back on a StripeConnectionError even when retrieve shows requires_capture — the capture may still be in flight (#5722 M2)", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "applied", appliedAt: new Date() })
      );
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new StripeOperationError(new Error("connection lost"), "StripeConnectionError", true)
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      await expect(depositService.apply("dep-123")).rejects.toThrow(DepositCaptureAmbiguousError);

      // Only the initial CAS write happened — no rollback.
      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(1);
    });

    it("never claims confirmed success for a non-terminal PaymentIntent status like `processing` (#5722 M3)", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "applied", appliedAt: new Date() })
      );
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new StripeOperationError(new Error("card declined"), "StripeCardError", false)
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "processing",
      });

      await expect(depositService.apply("dep-123")).rejects.toThrow(DepositCaptureAmbiguousError);

      // Never rolled back and never written off — status is genuinely unknown.
      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(1);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ depositId: "dep-123", intentStatus: "processing" }),
        expect.stringMatching(/not confirmed/i)
      );
    });

    it("logs at error level (never throws) when the rollback CAS write loses a concurrent race (#5722 M1)", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "applied", appliedAt: new Date() })
      );
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 }); // rollback CAS lost the race
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new StripeOperationError(new Error("stripe boom"), "StripeInvalidRequestError", false)
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      // The original capture error still surfaces — a lost rollback race
      // never throws its own error on top of it.
      await expect(depositService.apply("dep-123")).rejects.toThrow(/stripe boom/);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ depositId: "dep-123", fromStatus: "applied" }),
        expect.stringMatching(/concurrent-update race/i)
      );
    });
  });

  describe("refund (held -> refunded)", () => {
    it("transitions held deposit to refunded", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      const refundedDeposit = makeDeposit({ status: "refunded", refundedAt: new Date() });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(refundedDeposit);
      mockStripe.cancelPaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "canceled",
      });

      const result = await depositService.refund("dep-123");

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep-123", status: "held" },
          data: expect.objectContaining({
            status: "refunded",
            refundedAt: expect.any(Date),
          }),
        })
      );
      expect(result.status).toBe("refunded");
    });

    it("throws if deposit not in held state", async () => {
      const pendingDeposit = makeDeposit({ status: "pending" });
      mockDepositDb.findUnique.mockResolvedValueOnce(pendingDeposit);

      await expect(depositService.refund("dep-123")).rejects.toThrow(
        /invalid.*transition|cannot transition/i
      );
    });

    it("throws a conflict error if the CAS races (updateMany returns count 0) without calling Stripe", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 }); // lost the race

      await expect(depositService.refund("dep-123")).rejects.toThrow(
        /conflict|lost.*race|concurrent/i
      );
      expect(mockStripe.cancelPaymentIntent).not.toHaveBeenCalled();
    });

    it("passes an idempotency key keyed on depositId + action to Stripe", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "refunded" }));
      mockStripe.cancelPaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "canceled",
      });

      await depositService.refund("dep-123");

      expect(mockStripe.cancelPaymentIntent).toHaveBeenCalledWith("pi_test_123", "dep-123:refund");
    });

    // #5753: refund()'s error handling used to treat ANY cancelPaymentIntent
    // failure as ambiguous and roll back to `held` unconditionally — racing
    // Stripe's own payment_intent.canceled webhook, which only acts on `held`
    // rows. If the webhook found the row already `refunded` (a no-op) before
    // this rollback ran, the row was left at `held` forever with no future
    // event able to fix it (Stripe fires that webhook only once). The fix
    // mirrors the capture paths' `_reconcileCaptureFailure`: retrieve the
    // PaymentIntent and branch on its REAL status instead of guessing.
    it(
      "definitely-not-canceled case: rolls back DB to held and rethrows when the retrieved " +
        "PaymentIntent confirms the cancel did NOT happen (still requires_capture, #5753)",
      async () => {
        const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
        mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
        mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
        mockDepositDb.findUnique.mockResolvedValueOnce(
          makeDeposit({ status: "refunded", refundedAt: new Date() })
        );
        mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
        mockStripe.cancelPaymentIntent.mockRejectedValueOnce(new Error("stripe boom"));
        mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
          id: "pi_test_123",
          status: "requires_capture",
        });

        await expect(depositService.refund("dep-123")).rejects.toThrow(/stripe boom/);

        expect(mockStripe.retrievePaymentIntent).toHaveBeenCalledWith("pi_test_123");
        expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(2);
        expect(mockDepositDb.updateMany).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            where: { id: "dep-123", status: "refunded" },
            data: expect.objectContaining({ status: "held", refundedAt: null }),
          })
        );
      }
    );

    // Ordering 1: the cancel webhook races in and finds the row already
    // `refunded` (from the DB-first write below) BEFORE this reconciliation
    // runs — onPaymentIntentCanceled only acts on `held` rows, so it no-ops.
    // This reconciliation must independently confirm the cancel succeeded and
    // never roll back, regardless of whether that no-op already happened.
    it(
      "ordering: webhook-before-rollback — keeps the deposit refunded (no rollback) when " +
        "the retrieved PaymentIntent confirms it is already canceled (#5753)",
      async () => {
        const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
        mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
        mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
        mockDepositDb.findUnique.mockResolvedValueOnce(
          makeDeposit({ status: "refunded", refundedAt: new Date() })
        );
        mockStripe.cancelPaymentIntent.mockRejectedValueOnce(new Error("response lost"));
        mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
          id: "pi_test_123",
          status: "canceled",
        });

        const result = await depositService.refund("dep-123");

        expect(result.status).toBe("refunded");
        expect(mockStripe.retrievePaymentIntent).toHaveBeenCalledWith("pi_test_123");
        // Only the initial DB-first write — no rollback attempted.
        expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(1);
      }
    );

    // Ordering 2: the mirror of ordering 1 — the cancel webhook instead
    // arrives AFTER this reconciliation has already run and kept the row
    // `refunded`. Exercised at the webhook-handler level in
    // stripe-webhook.test.ts ("ordering: webhook-after-rollback"); asserting
    // both orderings land on the identical terminal state (never `held`) is
    // the point of #5753 — see that test for the webhook-side half.

    // Stripe-flow review of #5757: leaving the row `refunded` whenever the
    // cancel isn't PROVEN is unsafe — a live hold (retrieve failed during an
    // egress outage) or captured money (`succeeded`/`processing`) would be
    // labeled refunded with nothing ever correcting it. Only a retrieved
    // `canceled` keeps `refunded`; every other outcome rolls back to `held`,
    // which is recoverable (a later refund() retrieves `canceled`, or a later
    // forfeit/apply writes it off as `uncollectable`).
    it(
      "retrieve-fails case: rolls back to held and rethrows the original error when the " +
        "PaymentIntent cannot be retrieved after a cancel failure (#5753)",
      async () => {
        const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
        mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
        mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
        mockDepositDb.findUnique.mockResolvedValueOnce(
          makeDeposit({ status: "refunded", refundedAt: new Date() })
        );
        mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
        mockStripe.cancelPaymentIntent.mockRejectedValueOnce(new Error("stripe boom"));
        mockStripe.retrievePaymentIntent.mockRejectedValueOnce(new Error("network blip"));

        await expect(depositService.refund("dep-123")).rejects.toThrow(/stripe boom/);

        expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(2);
        expect(mockDepositDb.updateMany).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            where: { id: "dep-123", status: "refunded" },
            data: expect.objectContaining({ status: "held", refundedAt: null }),
          })
        );
      }
    );

    it.each(["succeeded", "processing"])(
      "already-captured case: rolls back to held and throws DepositAlreadyCapturedError when the " +
        "retrieved PaymentIntent is %s — never records a refund for captured money (#5753)",
      async (intentStatus) => {
        const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
        mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
        mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
        mockDepositDb.findUnique.mockResolvedValueOnce(
          makeDeposit({ status: "refunded", refundedAt: new Date() })
        );
        mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
        mockStripe.cancelPaymentIntent.mockRejectedValueOnce(new Error("cannot cancel"));
        mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
          id: "pi_test_123",
          status: intentStatus,
        });

        const error = await depositService.refund("dep-123").catch((e: unknown) => e);

        expect(error).toBeInstanceOf(DepositAlreadyCapturedError);
        expect(error).toMatchObject({
          depositId: "dep-123",
          stripePaymentIntentId: "pi_test_123",
          intentStatus,
        });
        expect(mockDepositDb.updateMany).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            where: { id: "dep-123", status: "refunded" },
            data: expect.objectContaining({ status: "held" }),
          })
        );
      }
    );

    it("still rethrows the original error when the rollback itself fails (#5753)", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "refunded", refundedAt: new Date() })
      );
      mockDepositDb.updateMany.mockRejectedValueOnce(new Error("db down"));
      mockStripe.cancelPaymentIntent.mockRejectedValueOnce(new Error("stripe boom"));
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      await expect(depositService.refund("dep-123")).rejects.toThrow(/stripe boom/);
    });

    it("skips the Stripe cancel call when skipStripeCancel is set (intent already canceled)", async () => {
      // The canceled webhook fires because Stripe already canceled the intent
      // — calling cancelPaymentIntent again would fail on an already-canceled
      // intent and Stripe would retry the webhook forever (#5719 item 5).
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "refunded", refundedAt: new Date() })
      );

      const result = await depositService.refund("dep-123", { skipStripeCancel: true });

      expect(result.status).toBe("refunded");
      expect(mockStripe.cancelPaymentIntent).not.toHaveBeenCalled();
    });
  });

  describe("expireAuthorization (held -> uncollectable, #5725 item 3)", () => {
    it("transitions a held deposit to uncollectable, never calling Stripe", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "uncollectable", uncollectableAt: new Date() })
      );

      const result = await depositService.expireAuthorization("dep-123");

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep-123", status: "held" },
          data: expect.objectContaining({
            status: "uncollectable",
            uncollectableAt: expect.any(Date),
          }),
        })
      );
      expect(result.status).toBe("uncollectable");
      expect(mockStripe.cancelPaymentIntent).not.toHaveBeenCalled();
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
    });

    it("throws if the deposit is not in held state", async () => {
      const pendingDeposit = makeDeposit({ status: "pending" });
      mockDepositDb.findUnique.mockResolvedValueOnce(pendingDeposit);

      await expect(depositService.expireAuthorization("dep-123")).rejects.toThrow(
        /invalid.*transition|cannot transition/i
      );
    });

    it("throws a conflict error if the CAS races (updateMany returns count 0)", async () => {
      const heldDeposit = makeDeposit({ status: "held" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(depositService.expireAuthorization("dep-123")).rejects.toThrow(
        /conflict|lost.*race|concurrent/i
      );
    });
  });

  describe("recordPostCaptureRefund (#5725 item 2)", () => {
    afterEach(() => {
      mockDepositDb.findUnique.mockReset();
      mockDepositDb.updateMany.mockReset();
      mockStripe.findDepositRefund.mockReset();
    });

    it("persists Stripe's cumulative amount_refunded for a forfeited deposit without changing status", async () => {
      const forfeitedDeposit = makeDeposit({
        status: "forfeited",
        forfeitedAt: new Date(),
        stripePaymentIntentId: "pi_test_123",
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(forfeitedDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce({
        ...forfeitedDeposit,
        postCaptureRefundCents: 2500,
      });

      const result = await depositService.recordPostCaptureRefund("dep-123", 2500);

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith({
        where: {
          id: "dep-123",
          OR: [{ postCaptureRefundCents: null }, { postCaptureRefundCents: { lt: 2500 } }],
        },
        data: { postCaptureRefundCents: 2500 },
      });
      expect(result.status).toBe("forfeited");
      expect(result.postCaptureRefundCents).toBe(2500);
    });

    // #5725 HIGH-1: refundPartial's OWN Stripe refund of refundAmountCents
    // fires this exact charge.refunded webhook, so amount_refunded already
    // includes money WE sent back — only the amount ABOVE our own leg is a
    // genuine post-capture (dashboard) refund.
    it("subtracts our own refundPartial leg for a partial_refunded deposit — equal amounts record nothing", async () => {
      const partiallyRefunded = makeDeposit({
        status: "partial_refunded",
        refundAmountCents: 2000,
        stripePaymentIntentId: "pi_test_123",
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(partiallyRefunded);

      const result = await depositService.recordPostCaptureRefund("dep-123", 2000);

      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
      expect(result.postCaptureRefundCents).toBe(partiallyRefunded.postCaptureRefundCents);
    });

    it("records only the amount beyond our own refundPartial leg", async () => {
      const partiallyRefunded = makeDeposit({
        status: "partial_refunded",
        refundAmountCents: 2000,
        stripePaymentIntentId: "pi_test_123",
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(partiallyRefunded);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce({
        ...partiallyRefunded,
        postCaptureRefundCents: 1000,
      });

      const result = await depositService.recordPostCaptureRefund("dep-123", 3000);

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { postCaptureRefundCents: 1000 } })
      );
      expect(result.postCaptureRefundCents).toBe(1000);
    });

    // Whoever sent it, a refund first covers the one the guest was promised (#15107). Readers
    // subtract the planned refund and this figure, so counting it here too would show less kept.
    it.each([
      ["finishes the planned refund by hand", 2000, []],
      ["sends part of the planned refund", 500, []],
      ["finishes it and adds goodwill", 2600, [600]],
    ])("records only money beyond the planned refund when staff %s", async (_case, total, want) => {
      mockDepositDb.findUnique.mockResolvedValue(
        makeDeposit({
          status: "partial_refunded",
          refundAmountCents: 2000,
          stripePaymentIntentId: "pi_test_123",
        })
      );
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      mockStripe.findDepositRefund.mockResolvedValue(null); // our own refund never landed

      await depositService.recordPostCaptureRefund("dep-123", total);

      expect(
        mockDepositDb.updateMany.mock.calls.map(([c]) => c.data.postCaptureRefundCents)
      ).toEqual(want);
    });

    it("counts every refund of a saved card, which was only ever charged the fee", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "partial_refunded",
          feeAmountCents: 3000,
          refundAmountCents: 2000,
          stripePaymentIntentId: "pi_test_123",
          stripeSetupIntentId: "seti_1",
        })
      );
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit());
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      await depositService.recordPostCaptureRefund("dep-123", 3000);

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { postCaptureRefundCents: 3000 } })
      );
    });

    // #5725 MEDIUM-2: Stripe webhooks can be redelivered or arrive out of
    // order — a smaller/earlier cumulative amount must never regress an
    // already-recorded larger one.
    it("is monotonic — a smaller, later delivery does not regress an already-recorded larger amount", async () => {
      const forfeitedDeposit = makeDeposit({ status: "forfeited" });
      mockDepositDb.findUnique.mockResolvedValueOnce(forfeitedDeposit);
      // The DB-level guard (postCaptureRefundCents is null OR lt new value)
      // is what actually prevents the regression; simulate it losing the
      // race here by returning count: 0.
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 });
      mockDepositDb.findUnique.mockResolvedValueOnce({
        ...forfeitedDeposit,
        postCaptureRefundCents: 2500,
      });

      const result = await depositService.recordPostCaptureRefund("dep-123", 1000);

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith({
        where: {
          id: "dep-123",
          OR: [{ postCaptureRefundCents: null }, { postCaptureRefundCents: { lt: 1000 } }],
        },
        data: { postCaptureRefundCents: 1000 },
      });
      // The stale write never landed — the row still reads the earlier, larger value.
      expect(result.postCaptureRefundCents).toBe(2500);
    });
  });

  describe("recordPostCaptureRefund after a charged upgrade fee (#14805)", () => {
    afterEach(() => {
      mockDepositDb.findUnique.mockReset();
      mockDepositDb.updateMany.mockReset();
      mockStripe.findDepositRefund.mockReset();
    });
    const charged = makeDeposit({
      status: "partial_refunded",
      amountCents: 10_000,
      upgradeFeeCents: 2_500,
      upgradeFeeChargedCents: 2_500,
      feeAmountCents: 2_500,
      refundAmountCents: 7_500,
      stripePaymentIntentId: "pi_1",
    });
    const recorded = () =>
      mockDepositDb.updateMany.mock.calls.map(([call]) => call.data.postCaptureRefundCents);
    beforeEach(() => {
      mockDepositDb.findUnique.mockResolvedValue(charged);
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      mockStripe.findDepositRefund.mockResolvedValue(null);
    });

    it("does not count the released rest of the hold as money given back", async () => {
      await depositService.recordPostCaptureRefund("dep-123", 7_500);
      expect(recorded()).toEqual([]);
      await depositService.recordPostCaptureRefund("dep-123", 8_500);
      expect(recorded()).toEqual([1_000]);
    });

    it("counts a refund of the fee when Stripe leaves the released part out", async () => {
      await depositService.recordPostCaptureRefund("dep-123", 2_500);
      expect(recorded()).toEqual([2_500]);
    });
  });

  describe("forfeit (held -> forfeited)", () => {
    it("transitions held deposit to forfeited", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      const forfeitedDeposit = makeDeposit({ status: "forfeited", forfeitedAt: new Date() });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(forfeitedDeposit);
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      const result = await depositService.forfeit("dep-123", "no_show");

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep-123", status: "held" },
          data: expect.objectContaining({
            status: "forfeited",
            forfeitedAt: expect.any(Date),
          }),
        })
      );
      expect(result.status).toBe("forfeited");
    });

    it("persists the caller-supplied origin so a later retry can gate recapture on it (#5744 LOW-A)", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "forfeited", forfeitOrigin: "cancellation" })
      );
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      await depositService.forfeit("dep-123", "cancellation");

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ forfeitOrigin: "cancellation" }),
        })
      );
    });

    it("throws if deposit not in held state", async () => {
      const appliedDeposit = makeDeposit({ status: "applied" });
      mockDepositDb.findUnique.mockResolvedValueOnce(appliedDeposit);

      await expect(depositService.forfeit("dep-123", "no_show")).rejects.toThrow(
        /invalid.*transition|cannot transition/i
      );
    });

    it("throws a conflict error if the CAS races (updateMany returns count 0) without calling Stripe", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 }); // lost the race

      await expect(depositService.forfeit("dep-123", "no_show")).rejects.toThrow(
        /conflict|lost.*race|concurrent/i
      );
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
    });

    it("passes an idempotency key keyed on depositId + action to Stripe", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "forfeited" }));
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      await depositService.forfeit("dep-123", "no_show");

      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledWith(
        "pi_test_123",
        "dep-123:forfeit"
      );
    });

    it("rolls back DB to held when Stripe capture fails with an error proving no capture happened (#5722 M2)", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "forfeited", forfeitedAt: new Date() })
      );
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new StripeOperationError(new Error("stripe boom"), "StripeInvalidRequestError", false)
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      await expect(depositService.forfeit("dep-123", "no_show")).rejects.toThrow(/stripe boom/);

      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(2);
      expect(mockDepositDb.updateMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { id: "dep-123", status: "forfeited" },
          data: expect.objectContaining({ status: "held", forfeitedAt: null }),
        })
      );
    });

    it("does NOT roll back a forfeit when an ambiguous capture error verifies as already captured", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "forfeited", forfeitedAt: new Date() })
      );
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(new Error("timeout"));
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      await expect(depositService.forfeit("dep-123", "no_show")).rejects.toThrow(/timeout/);

      // Only the initial CAS write happened — no rollback.
      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(1);
    });
  });

  describe("refundPartial (held -> partial_refunded)", () => {
    it("transitions held deposit to partial_refunded and partially refunds", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      const partialDeposit = makeDeposit({
        status: "partial_refunded",
        refundedAt: new Date(),
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(partialDeposit);
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.createPartialRefund.mockResolvedValueOnce({
        id: "re_1",
        status: "succeeded",
        amount: 3000,
      });

      const result = await depositService.refundPartial("dep-123", 3000);

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep-123", status: "held" },
          data: expect.objectContaining({
            status: "partial_refunded",
            refundedAt: expect.any(Date),
          }),
        })
      );
      expect(result.status).toBe("partial_refunded");
      // The invocation that itself just transitioned the row already knows
      // nothing has been refunded yet — it must not spend a Stripe read
      // confirming what it just caused (the H2 ground-truth check is for
      // retries replaying a stale idempotency key, see "is re-entrant" below).
      expect(mockStripe.findDepositRefund).not.toHaveBeenCalled();
    });

    it("throws if deposit not in held state", async () => {
      const appliedDeposit = makeDeposit({ status: "applied" });
      mockDepositDb.findUnique.mockResolvedValueOnce(appliedDeposit);

      await expect(depositService.refundPartial("dep-123", 3000)).rejects.toThrow(
        /invalid.*transition|cannot transition/i
      );
    });

    it("throws if deposit not found", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(null);

      await expect(depositService.refundPartial("dep-nope", 3000)).rejects.toThrow(/not found/i);
    });

    it("throws a conflict error if the CAS races (updateMany returns count 0) without calling Stripe", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 }); // lost the race

      await expect(depositService.refundPartial("dep-123", 3000)).rejects.toThrow(
        /conflict|lost.*race|concurrent/i
      );
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
    });

    it("updates DB to partial_refunded before calling Stripe (DB-first ordering)", async () => {
      const order: string[] = [];
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockImplementationOnce(async () => {
        order.push("db");
        return { count: 1 };
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "partial_refunded" }));
      mockStripe.capturePaymentIntent.mockImplementationOnce(async () => {
        order.push("capture");
        return { id: "pi_test_123", status: "succeeded" };
      });
      mockStripe.createPartialRefund.mockImplementationOnce(async () => {
        order.push("refund");
        return { id: "re_1", status: "succeeded", amount: 3000 };
      });

      await depositService.refundPartial("dep-123", 3000);

      expect(order).toEqual(["db", "capture", "refund"]);
    });

    it("passes a stable idempotency key on the capture", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "partial_refunded" }));
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.createPartialRefund.mockResolvedValueOnce({
        id: "re_1",
        status: "succeeded",
        amount: 3000,
      });

      await depositService.refundPartial("dep-123", 3000);

      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledWith(
        "pi_test_123",
        "dep-123:refundPartial"
      );
    });

    it("passes a stable idempotency key on the refund", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "partial_refunded" }));
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.createPartialRefund.mockResolvedValueOnce({
        id: "re_1",
        status: "succeeded",
        amount: 3000,
      });

      await depositService.refundPartial("dep-123", 3000);

      expect(mockStripe.createPartialRefund).toHaveBeenCalledWith(
        "pi_test_123",
        3000,
        "dep-123",
        "dep-123:refundPartial:refund"
      );
    });

    it("rolls back DB to held when the CAPTURE fails with an error proving no capture happened (#5722 M2)", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "partial_refunded", refundedAt: new Date() })
      );
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new StripeOperationError(
          new Error("stripe capture boom"),
          "StripeInvalidRequestError",
          false
        )
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      await expect(depositService.refundPartial("dep-123", 3000)).rejects.toThrow(
        /stripe capture boom/
      );

      // CAS write + rollback both via updateMany, verified via retrieve
      // (#5719 M3 — routed through the same reconciliation helper as apply/forfeit).
      expect(mockStripe.retrievePaymentIntent).toHaveBeenCalledWith("pi_test_123");
      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(2);
      expect(mockDepositDb.updateMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { id: "dep-123", status: "partial_refunded" },
          data: expect.objectContaining({
            status: "held",
            refundedAt: null,
            feeAmountCents: null,
            refundAmountCents: null,
          }),
        })
      );
      // The refund must never be attempted when the capture failed.
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("still sends the guest's refund when the capture throws but Stripe confirms it succeeded (ambiguous capture) (#5722)", async () => {
      // The capture leg's error was purely transport-side: retrieve confirms
      // the charge landed. Skipping the refund leg here would leave the row
      // `partial_refunded` with the guest's remainder never sent and nothing
      // to retry it — a silent under-refund (stripe-flow-reviewer, PR #5722).
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "partial_refunded", refundedAt: new Date() })
      );
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(new Error("socket hang up"));
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.createPartialRefund.mockResolvedValueOnce({
        id: "re_1",
        status: "succeeded",
        amount: 3000,
      });

      const result = await depositService.refundPartial("dep-123", 3000);

      expect(mockStripe.createPartialRefund).toHaveBeenCalledWith(
        "pi_test_123",
        3000,
        "dep-123",
        "dep-123:refundPartial:refund"
      );
      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(1);
      expect(result.status).toBe("partial_refunded");
    });

    it("does NOT roll back to held when capture succeeds but the refund throws (card is captured) (#5722 H1)", async () => {
      // Money-safety: once captured, rolling back to `held` would lie about the
      // charge and re-capture on retry. The row must stay partial_refunded and
      // a distinct error (never the raw Stripe error) must surface so a
      // caller can never mistake this for a fully-resolved operation just
      // because the row's status already matches the target.
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "partial_refunded", refundedAt: new Date() })
      );
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.createPartialRefund.mockRejectedValueOnce(new Error("stripe refund boom"));

      const error: unknown = await depositService
        .refundPartial("dep-123", 3000)
        .catch((err: unknown) => err);

      expect(error).toBeInstanceOf(DepositRefundLegIncompleteError);
      expect(error).toMatchObject({
        cause: expect.objectContaining({ message: expect.stringContaining("stripe refund boom") }),
      });

      // Only the CAS write happened — no rollback to held.
      expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(1);
    });

    it("does NOT replay the refund when verifying the already-refunded amount fails — fails closed instead (#5722 R4 HIGH-1)", async () => {
      // Past the idempotency key's ~24h TTL, silently assuming "not yet
      // refunded" and replaying the refund on a verify failure risks a
      // double refund. The verify failure must itself surface as an
      // incomplete-leg error, never as a green light to call
      // createPartialRefund.
      const partialDeposit = makeDeposit({
        status: "partial_refunded",
        stripePaymentIntentId: "pi_test_123",
        refundedAt: new Date(),
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(partialDeposit);
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.findDepositRefund.mockRejectedValueOnce(new Error("network blip"));

      const error: unknown = await depositService
        .refundPartial("dep-123", 3000)
        .catch((err: unknown) => err);

      expect(error).toBeInstanceOf(DepositRefundLegIncompleteError);
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("is re-entrant: a retry already in partial_refunded replays Stripe without re-transitioning", async () => {
      mockStripe.getChargeAmounts.mockResolvedValueOnce({ capturedCents: 5000, refundedCents: 0 });
      const partialDeposit = makeDeposit({
        status: "partial_refunded",
        stripePaymentIntentId: "pi_test_123",
        refundedAt: new Date(),
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(partialDeposit);
      // H2 ground-truth checks on retry: not yet captured, not yet refunded.
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockStripe.findDepositRefund.mockResolvedValueOnce(null);
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.createPartialRefund.mockResolvedValueOnce({
        id: "re_1",
        status: "succeeded",
        amount: 3000,
      });

      const result = await depositService.refundPartial("dep-123", 3000);

      // No DB write on the retry — the row is already partial_refunded.
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
      // Stripe steps replay with their idempotency keys.
      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledWith(
        "pi_test_123",
        "dep-123:refundPartial"
      );
      expect(mockStripe.createPartialRefund).toHaveBeenCalledWith(
        "pi_test_123",
        3000,
        "dep-123",
        "dep-123:refundPartial:refund"
      );
      expect(result.status).toBe("partial_refunded");
    });

    it("does NOT roll back to held when a re-entrant retry's capture fails (card already captured)", async () => {
      // The first attempt already captured the card and moved the row to
      // partial_refunded. A transient failure on the re-entrant capture replay
      // must NOT roll back to `held` — that would lie about the charge and let a
      // later `refund`/`forfeit` act on an already-captured intent. It also
      // must not surface as the raw Stripe error: this invocation is
      // re-entrant (a PRIOR invocation already wrote the row to
      // partial_refunded), which structurally rules out "capture never
      // happened" — a confirmed-never-happened case would already have been
      // rolled back to `held` by that prior invocation. So a replay failure
      // here can only mean ambiguous or already-succeeded, never "nothing was
      // charged" (#5722 R4 LOW-1).
      const partialDeposit = makeDeposit({
        status: "partial_refunded",
        stripePaymentIntentId: "pi_test_123",
        refundedAt: new Date(),
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(partialDeposit);
      // H2 pre-check: not yet confirmed succeeded, so the capture call proceeds.
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(new Error("transient network blip"));

      const error: unknown = await depositService
        .refundPartial("dep-123", 3000)
        .catch((err: unknown) => err);

      expect(error).toBeInstanceOf(DepositCaptureAmbiguousError);
      expect(error).toMatchObject({
        intentStatus: "requires_capture",
        cause: expect.objectContaining({
          message: expect.stringContaining("transient network blip"),
        }),
      });

      // Re-entrant path: no transition write and — crucially — no rollback:
      // this invocation never transitioned the row, so it has nothing of its
      // own to reconcile.
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
      // Only the H2 pre-check retrieve ran — no post-failure reconciliation retrieve.
      expect(mockStripe.retrievePaymentIntent).toHaveBeenCalledTimes(1);
    });

    it("throws an ambiguous (not generic) capture error when the re-entrant retry's own verify AND replay both fail (#5722 R4 LOW-1)", async () => {
      // Past the idempotency key's TTL, a re-entrant capture replay can fail
      // even after the pre-check retrieve itself failed to verify anything.
      // The card was almost certainly already charged (this row only reaches
      // partial_refunded via a prior successful DB-first transition) — the
      // generic "could not process the deposit" message would misleadingly
      // suggest nothing happened.
      const partialDeposit = makeDeposit({
        status: "partial_refunded",
        stripePaymentIntentId: "pi_test_123",
        refundedAt: new Date(),
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(partialDeposit);
      mockStripe.retrievePaymentIntent.mockRejectedValueOnce(new Error("network blip"));
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new Error("payment_intent_unexpected_state")
      );

      const error: unknown = await depositService
        .refundPartial("dep-123", 3000)
        .catch((err: unknown) => err);

      expect(error).toBeInstanceOf(DepositCaptureAmbiguousError);
      expect(error).toMatchObject({ intentStatus: "unknown" });
    });

    it("writes off a re-entrant retry as uncollectable when the pre-check confirms the intent was canceled (#5722 R5 LOW-2)", async () => {
      // The authorization died (e.g. Stripe auto-canceled it after ~7 days
      // uncaptured) before this row's capture ever landed — nothing was ever
      // charged and nothing ever will be. Must not attempt a doomed capture
      // replay against a canceled intent.
      const partialDeposit = makeDeposit({
        status: "partial_refunded",
        stripePaymentIntentId: "pi_test_123",
        refundedAt: new Date(),
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(partialDeposit);
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "canceled",
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const error: unknown = await depositService
        .refundPartial("dep-123", 3000)
        .catch((err: unknown) => err);

      expect(error).toBeInstanceOf(DepositWrittenOffUncollectableError);
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep-123", status: "partial_refunded" },
          data: expect.objectContaining({ status: "uncollectable" }),
        })
      );
    });

    it("skips the re-entrant capture replay when retrieve confirms it already succeeded (#5722 H2)", async () => {
      mockStripe.getChargeAmounts.mockResolvedValueOnce({ capturedCents: 5000, refundedCents: 0 });
      const partialDeposit = makeDeposit({
        status: "partial_refunded",
        stripePaymentIntentId: "pi_test_123",
        refundedAt: new Date(),
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(partialDeposit);
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.findDepositRefund.mockResolvedValueOnce(null);
      mockStripe.createPartialRefund.mockResolvedValueOnce({
        id: "re_1",
        status: "succeeded",
        amount: 3000,
      });

      await depositService.refundPartial("dep-123", 3000);

      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
      expect(mockStripe.createPartialRefund).toHaveBeenCalledWith(
        "pi_test_123",
        3000,
        "dep-123",
        "dep-123:refundPartial:refund"
      );
    });

    // Staff refunded by hand after our own refund failed, or another request's refund just landed
    // (#15105). Either counts toward the 3000 owed, so the guest is never paid twice.
    it.each([
      ["part of what is owed, so only the rest is sent", 1000, 2000],
      ["all that is owed, so nothing is sent", 3000, null],
      ["the whole charge, so nothing is sent", 5000, null],
    ])("settles a retry when Stripe already refunded %s", async (_case, refundedCents, sent) => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "partial_refunded",
          stripePaymentIntentId: "pi_test_123",
          refundedAt: new Date(),
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.findDepositRefund.mockResolvedValueOnce(null);
      mockStripe.getChargeAmounts.mockResolvedValueOnce({ capturedCents: 5000, refundedCents });

      await depositService.refundPartial("dep-123", 3000);

      // A new amount needs its own key, or Stripe replays the refused request.
      expect(mockStripe.createPartialRefund.mock.calls).toEqual(
        sent === null
          ? []
          : [["pi_test_123", sent, "dep-123", `dep-123:refundPartial:refund:${sent}`]]
      );
    });

    // Stripe answers a repeated key with the first refund's old reply and sends no money (#15128).
    it.each([
      ["the full amount", 1, 0, 3000, "dep-123:refundPartial:refund:3000:1"],
      ["the full amount again", 2, 0, 3000, "dep-123:refundPartial:refund:3000:2"],
      ["what staff left to refund", 1, 1000, 2000, "dep-123:refundPartial:refund:2000:1"],
    ])(
      "sends %s under a new key after failed refunds",
      async (_c, failed, refundedCents, sent, key) => {
        mockDepositDb.findUnique.mockResolvedValueOnce(
          makeDeposit({
            status: "partial_refunded",
            stripePaymentIntentId: "pi_test_123",
            refundedAt: new Date(),
          })
        );
        mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
          id: "pi_test_123",
          status: "succeeded",
        });
        mockStripe.findDepositRefund.mockResolvedValueOnce(null);
        mockStripe.getChargeAmounts.mockResolvedValueOnce({
          capturedCents: 5000,
          refundedCents,
        });
        mockStripe.countFailedDepositRefunds.mockResolvedValueOnce(failed);

        await depositService.refundPartial("dep-123", 3000);

        expect(mockStripe.createPartialRefund.mock.calls).toEqual([
          ["pi_test_123", sent, "dep-123", key],
        ]);
      }
    );

    it("sends no refund when the failed refunds cannot be counted", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "partial_refunded",
          stripePaymentIntentId: "pi_test_123",
          refundedAt: new Date(),
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.findDepositRefund.mockResolvedValueOnce(null);
      mockStripe.getChargeAmounts.mockResolvedValueOnce({ capturedCents: 5000, refundedCents: 0 });
      mockStripe.countFailedDepositRefunds.mockRejectedValueOnce(new Error("stripe down"));

      await expect(depositService.refundPartial("dep-123", 3000)).rejects.toThrow(
        DepositRefundLegIncompleteError
      );
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("sends no refund when Stripe's totals cannot be read on a retry", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "partial_refunded",
          stripePaymentIntentId: "pi_test_123",
          refundedAt: new Date(),
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.findDepositRefund.mockResolvedValueOnce(null);
      mockStripe.getChargeAmounts.mockRejectedValueOnce(new Error("Stripe is down"));

      await expect(depositService.refundPartial("dep-123", 3000)).rejects.toBeInstanceOf(
        DepositRefundLegIncompleteError
      );
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("skips the re-entrant refund replay when the charge is already refunded for the full amount (#5722 H2)", async () => {
      const partialDeposit = makeDeposit({
        status: "partial_refunded",
        stripePaymentIntentId: "pi_test_123",
        refundedAt: new Date(),
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(partialDeposit);
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.findDepositRefund.mockResolvedValueOnce({ id: "re_ours", amount: 3000 });

      await depositService.refundPartial("dep-123", 3000);

      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("rejects a refund amount greater than the deposit", async () => {
      const heldDeposit = makeDeposit({
        status: "held",
        amountCents: 5000,
        stripePaymentIntentId: "pi_test_123",
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);

      await expect(depositService.refundPartial("dep-123", 6000)).rejects.toThrow(
        /invalid.*amount/i
      );
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
    });

    it("rejects a negative refund amount", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);

      await expect(depositService.refundPartial("dep-123", -1)).rejects.toThrow(/invalid.*amount/i);
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
    });

    it("accepts a refund equal to the deposit amount (upper boundary)", async () => {
      const heldDeposit = makeDeposit({
        status: "held",
        amountCents: 5000,
        stripePaymentIntentId: "pi_test_123",
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "partial_refunded" }));
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.createPartialRefund.mockResolvedValueOnce({
        id: "re_1",
        status: "succeeded",
        amount: 5000,
      });

      await expect(depositService.refundPartial("dep-123", 5000)).resolves.toBeDefined();
      expect(mockStripe.createPartialRefund).toHaveBeenCalledTimes(1);
    });

    it("accepts a zero refund: captures the hold but sends no refund to Stripe (lower boundary)", async () => {
      const heldDeposit = makeDeposit({
        status: "held",
        amountCents: 5000,
        stripePaymentIntentId: "pi_test_123",
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "partial_refunded" }));
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      await expect(depositService.refundPartial("dep-123", 0)).resolves.toBeDefined();
      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledTimes(1);
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("persists feeAmountCents and refundAmountCents on the deposit row at transition time", async () => {
      // The persisted amounts enable safe retry across the no-show boundary.
      const heldDeposit = makeDeposit({
        status: "held",
        amountCents: 10000,
        stripePaymentIntentId: "pi_test_123",
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "partial_refunded" }));
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });
      mockStripe.createPartialRefund.mockResolvedValueOnce({
        id: "re_1",
        status: "succeeded",
        amount: 6000,
      });

      await depositService.refundPartial("dep-123", 6000);

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            feeAmountCents: 4000, // 10000 - 6000
            refundAmountCents: 6000,
          }),
        })
      );
    });

    it("does not call Stripe refund when refundAmountCents is 0 (still transitions + captures)", async () => {
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      mockDepositDb.findUnique.mockResolvedValueOnce(heldDeposit);
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "partial_refunded" }));
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      await depositService.refundPartial("dep-123", 0);

      expect(mockStripe.capturePaymentIntent).toHaveBeenCalled();
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("is re-entrant with a zero refund: replays the capture but never checks or calls the Stripe refund leg", async () => {
      // A retry (already partial_refunded) with a 100%-fee refund must skip
      // the whole refund branch up front — not merely end up not calling
      // createPartialRefund after first spending a Stripe read on
      // findDepositRefund, which a retry can't need: a zero refund has
      // nothing to verify against ground truth.
      const partialDeposit = makeDeposit({
        status: "partial_refunded",
        stripePaymentIntentId: "pi_test_123",
        refundedAt: new Date(),
      });
      mockDepositDb.findUnique.mockResolvedValueOnce(partialDeposit);
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      const result = await depositService.refundPartial("dep-123", 0);

      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledWith(
        "pi_test_123",
        "dep-123:refundPartial"
      );
      expect(mockStripe.findDepositRefund).not.toHaveBeenCalled();
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
      expect(result.status).toBe("partial_refunded");
    });
  });

  describe("verifyCaptureCompleted (#5722 R4 MED-1, R5 MED-1/LOW-2)", () => {
    // Re-verifies a deposit already sitting at a capture-based terminal
    // status (forfeited/applied) whose Stripe outcome was never confirmed —
    // the DepositCaptureAmbiguousError case (#5722 M3) leaves the row there
    // without proof. A no-show/cancellation retry must call this before
    // trusting that status, never write a final reservation status on top of
    // an unconfirmed or dead capture.
    it("returns succeeded when Stripe confirms the PaymentIntent already succeeded", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "forfeited", stripePaymentIntentId: "pi_test_123" })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        true
      );

      expect(result).toBe("succeeded");
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
    });

    it("re-captures with the forfeit idempotency key when allowRecapture is true and fromStatus is forfeited — the ONE safe case (#5722 R5 MED-1)", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "forfeited", stripePaymentIntentId: "pi_test_123" })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        true
      );

      expect(result).toBe("recaptured");
      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledWith(
        "pi_test_123",
        "dep-123:forfeit"
      );
    });

    it("lets a late fee that never landed go back to held, uncharged (#15086)", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "partial_refunded",
          stripePaymentIntentId: "pi_test_123",
          feeAmountCents: 2500,
          refundAmountCents: 2500,
          refundedAt: BEYOND_ROLLBACK_SAFETY_WINDOW,
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      await expect(
        depositService.verifyCaptureCompleted("dep-123", "partial_refunded", "refundedAt", false)
      ).resolves.toBe("rolled-back-to-held");

      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "held", feeAmountCents: null }),
        })
      );
    });

    it("rolls back to held instead of re-capturing when allowRecapture is false — e.g. ANY cancel context (#5722 R5 MED-1)", async () => {
      // A staff cancel (waive fees, refund in full), a free-window guest
      // cancel, or a no-show whose policy calls for less than 100% must
      // NEVER re-capture the full deposit against a policy this retry isn't
      // itself evaluating.
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "forfeited",
          stripePaymentIntentId: "pi_test_123",
          forfeitedAt: BEYOND_ROLLBACK_SAFETY_WINDOW,
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        false
      );

      expect(result).toBe("rolled-back-to-held");
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep-123", status: "forfeited" },
          data: expect.objectContaining({ status: "held", forfeitedAt: null }),
        })
      );
    });

    it("NEVER re-captures an applied deposit even when allowRecapture is true — apply is never the SAME operation as a no-show/cancel retry (#5722 R5 MED-1)", async () => {
      // `applied` is only ever set by the explicit staff /deposits/:id/capture
      // route — a no-show or cancel retry landing on it is, by construction,
      // a DIFFERENT operation than whatever produced this status.
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "applied",
          stripePaymentIntentId: "pi_test_123",
          appliedAt: BEYOND_ROLLBACK_SAFETY_WINDOW,
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "applied",
        "appliedAt",
        true // even with the flag set — must still roll back, never recapture
      );

      expect(result).toBe("rolled-back-to-held");
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep-123", status: "applied" },
          data: expect.objectContaining({ status: "held", appliedAt: null }),
        })
      );
    });

    it("returns in-flight (not failed) within the safety window — a requires_capture read alone doesn't prove the in-flight capture is finished, and this is retryable (#5744 stripe-flow-reviewer follow-up)", async () => {
      // Pre-fix, this mapped to "failed" -> a 500 "requires manual
      // reconciliation" result — but nothing here actually needs a human:
      // once the safety window passes, a plain retry resolves it. "in-flight"
      // is a distinct, retryable outcome from "failed".
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "forfeited",
          stripePaymentIntentId: "pi_test_123",
          forfeitedAt: new Date(), // just now — well within the 5 min window
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        false
      );

      expect(result).toBe("in-flight");
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
    });

    it("rolls back at exactly the 5-minute boundary — the safety window is inclusive (#5744 stripe-flow-reviewer follow-up)", async () => {
      const now = new Date("2026-01-25T00:10:00.000Z");
      vi.useFakeTimers();
      vi.setSystemTime(now);
      try {
        mockDepositDb.findUnique.mockResolvedValueOnce(
          makeDeposit({
            status: "forfeited",
            stripePaymentIntentId: "pi_test_123",
            forfeitedAt: new Date(now.getTime() - 5 * 60 * 1000), // exactly 5 minutes ago
          })
        );
        mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
          id: "pi_test_123",
          status: "requires_capture",
        });
        mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

        const result = await depositService.verifyCaptureCompleted(
          "dep-123",
          "forfeited",
          "forfeitedAt",
          false
        );

        expect(result).toBe("rolled-back-to-held");
      } finally {
        vi.useRealTimers();
      }
    });

    it("does NOT roll back 1ms before the 5-minute boundary — the window is a lower bound, not an approximation (#5744 stripe-flow-reviewer follow-up)", async () => {
      const now = new Date("2026-01-25T00:10:00.000Z");
      vi.useFakeTimers();
      vi.setSystemTime(now);
      try {
        mockDepositDb.findUnique.mockResolvedValueOnce(
          makeDeposit({
            status: "forfeited",
            stripePaymentIntentId: "pi_test_123",
            forfeitedAt: new Date(now.getTime() - 5 * 60 * 1000 + 1), // 1ms short of 5 minutes
          })
        );
        mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
          id: "pi_test_123",
          status: "requires_capture",
        });

        const result = await depositService.verifyCaptureCompleted(
          "dep-123",
          "forfeited",
          "forfeitedAt",
          false
        );

        expect(result).toBe("in-flight");
        expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("fails closed instead of rolling back when the capture timestamp is missing — cannot prove the attempt is old enough (#5744 MEDIUM-A)", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "forfeited",
          stripePaymentIntentId: "pi_test_123",
          forfeitedAt: null,
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        false
      );

      expect(result).toBe("failed");
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
    });

    it("reports concurrent (not failed/rolled-back-to-held) when the rollback CAS write matches zero rows — another retry already moved the row (#5744 stripe-flow-reviewer REGRESSION fix)", async () => {
      // Pre-fix behaviour returned "rolled-back-to-held" unconditionally,
      // which callers re-verified via a getById check that caught this same
      // race and mapped it to the harmless 409. Reporting "failed" here
      // instead (the #5744 LOW-C fix) skipped that re-check and surfaced the
      // 500 manual-reconciliation result for an ordinary in-progress
      // conflict — a regression this fix restores as a DISTINCT "concurrent"
      // outcome so both callers can map it straight to their 409.
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "forfeited",
          stripePaymentIntentId: "pi_test_123",
          forfeitedAt: BEYOND_ROLLBACK_SAFETY_WINDOW,
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 });

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        false
      );

      expect(result).toBe("concurrent");
    });

    it("reports concurrent (not rolled-back-to-held) when the rollback CAS write itself throws, not just matches zero rows (mutation-testing survivor: the `.catch(() => 0)` around `_rollbackToHeld` was only ever exercised via a zero-row resolve, never a rejection)", async () => {
      // Distinguishes the `.catch(() => 0)` fallback from the CAS's own
      // `count === 0` path above: a thrown error must be folded into the
      // same "concurrent" outcome, not allowed to fall through to the
      // unconditional `"rolled-back-to-held"` return after the `if`.
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "forfeited",
          stripePaymentIntentId: "pi_test_123",
          forfeitedAt: BEYOND_ROLLBACK_SAFETY_WINDOW,
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockDepositDb.updateMany.mockRejectedValueOnce(new Error("connection reset"));

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        false
      );

      expect(result).toBe("concurrent");
    });

    it("reports failed (not uncollectable) when the write-off CAS write matches zero rows — a concurrent transition already moved the row (#5744 LOW-C)", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "forfeited", stripePaymentIntentId: "pi_test_123" })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "canceled",
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 });

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        true
      );

      expect(result).toBe("failed");
    });

    it("clears forfeitOrigin when rolling back to held — the row is no longer forfeited, so a stale origin must not survive (#5744 stripe-flow-reviewer follow-up)", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "forfeited",
          stripePaymentIntentId: "pi_test_123",
          forfeitedAt: BEYOND_ROLLBACK_SAFETY_WINDOW,
          forfeitOrigin: "no_show",
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      await depositService.verifyCaptureCompleted("dep-123", "forfeited", "forfeitedAt", false);

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "held", forfeitOrigin: null }),
        })
      );
    });

    it("clears forfeitOrigin when writing off as uncollectable (#5744 stripe-flow-reviewer follow-up)", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "forfeited",
          stripePaymentIntentId: "pi_test_123",
          forfeitOrigin: "no_show",
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "canceled",
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      await depositService.verifyCaptureCompleted("dep-123", "forfeited", "forfeitedAt", true);

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "uncollectable", forfeitOrigin: null }),
        })
      );
    });

    it("fails closed when the re-capture attempt itself throws", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "forfeited", stripePaymentIntentId: "pi_test_123" })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(new Error("stripe boom"));

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        true
      );

      expect(result).toBe("failed");
    });

    it("writes off as uncollectable and reports uncollectable when Stripe confirms canceled, rather than failing forever (#5722 R5 LOW-2)", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "forfeited", stripePaymentIntentId: "pi_test_123" })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "canceled",
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        true
      );

      expect(result).toBe("uncollectable");
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep-123", status: "forfeited" },
          data: expect.objectContaining({ status: "uncollectable" }),
        })
      );
    });

    it("fails closed when the verification retrieve itself throws", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "forfeited", stripePaymentIntentId: "pi_test_123" })
      );
      mockStripe.retrievePaymentIntent.mockRejectedValueOnce(new Error("network blip"));

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        true
      );

      expect(result).toBe("failed");
    });

    it("returns succeeded without calling Stripe when the deposit has no PaymentIntent (manual deposit)", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({ status: "forfeited", stripePaymentIntentId: null })
      );

      const result = await depositService.verifyCaptureCompleted(
        "dep-123",
        "forfeited",
        "forfeitedAt",
        true
      );

      expect(result).toBe("succeeded");
      expect(mockStripe.retrievePaymentIntent).not.toHaveBeenCalled();
    });
  });

  describe("writeOffUncaptured (applied/forfeited/partial_refunded -> uncollectable, #5722)", () => {
    it("clears only the given status's timestamp, leaving fee/refund fields untouched", async () => {
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const count = await depositService.writeOffUncaptured("dep-123", "applied");

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith({
        where: { id: "dep-123", status: "applied" },
        data: {
          status: "uncollectable",
          uncollectableAt: expect.any(Date),
          appliedAt: null,
          forfeitOrigin: null,
        },
      });
      expect(count).toBe(1);
    });

    it("also clears feeAmountCents and refundAmountCents when writing off from partial_refunded", async () => {
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const count = await depositService.writeOffUncaptured("dep-123", "partial_refunded");

      expect(mockDepositDb.updateMany).toHaveBeenCalledWith({
        where: { id: "dep-123", status: "partial_refunded" },
        data: {
          status: "uncollectable",
          uncollectableAt: expect.any(Date),
          refundedAt: null,
          forfeitOrigin: null,
          feeAmountCents: null,
          refundAmountCents: null,
          upgradeFeeChargedCents: null,
        },
      });
      expect(count).toBe(1);
    });

    it("returns 0 and logs instead of throwing when the CAS loses a concurrent-update race", async () => {
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 });

      const count = await depositService.writeOffUncaptured("dep-123", "forfeited");

      expect(count).toBe(0);
      expect(mockEventDb.create).not.toHaveBeenCalled();
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          depositId: "dep-123",
          fromStatus: "forfeited",
          action: "writeOffUncollectable",
        }),
        expect.stringContaining("lost a concurrent-update race")
      );
    });
  });

  describe("settleVisit (#14805)", () => {
    afterEach(() => {
      mockDepositDb.findUnique.mockReset();
      mockDepositDb.updateMany.mockReset();
      mockStripe.findDepositRefund.mockReset();
    });
    const held = (overrides: Partial<Deposit> = {}) =>
      makeDeposit({
        status: "held",
        amountCents: 10_000,
        stripePaymentIntentId: "pi_1",
        heldAt: new Date(),
        upgradeFeeCents: 2_500,
        ...overrides,
      });
    /** The deposit, seated at a table whose fee is now `tableFee`. */
    const seat = (deposit: Deposit, tableFee: number | null = 2_500) =>
      mockDepositDb.findUnique.mockResolvedValue({
        ...deposit,
        reservation: { table: { upgradeFeeCents: tableFee } },
      });
    const actor = { type: "staff", id: "user-1" } as const;

    it("charges only the fee, which lets go of the rest of the hold", async () => {
      seat(held());
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      await depositService.settleVisit("dep-123", { actor });
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith({
        where: { id: "dep-123", status: "held" },
        data: expect.objectContaining({
          status: "partial_refunded",
          feeAmountCents: 2_500,
          refundAmountCents: 7_500,
          upgradeFeeChargedCents: 2_500,
        }),
      });
      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledExactlyOnceWith(
        "pi_1",
        "dep-123:visitFee:2500",
        2_500
      );
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
      expect(mockStripe.cancelPaymentIntent).not.toHaveBeenCalled();
    });

    it.each([
      ["the deposit has no upgrade fee", held({ upgradeFeeCents: null }), 2_500],
      ["staff moved the party to a table without a fee", held(), null],
    ])("releases everything when %s", async (_why, deposit, tableFee) => {
      seat(deposit, tableFee);
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      await depositService.settleVisit("dep-123", { actor });
      expect(mockStripe.cancelPaymentIntent).toHaveBeenCalledOnce();
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
    });

    it("never charges more than the guest agreed to, nor more than the table they sat at", async () => {
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      seat(held(), 9_000);
      await depositService.settleVisit("dep-123");
      seat(held(), 1_000);
      await depositService.settleVisit("dep-123");
      expect(mockStripe.capturePaymentIntent.mock.calls.map((call) => call[2])).toEqual([
        2_500, 1_000,
      ]);
    });

    it("charges the whole deposit when it is only the fee", async () => {
      seat(held({ amountCents: 2_500 }));
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      await depositService.settleVisit("dep-123", { actor });
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ refundAmountCents: 0, upgradeFeeChargedCents: 2_500 }),
        })
      );
      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledExactlyOnceWith(
        "pi_1",
        "dep-123:visitFee:2500",
        2_500
      );
    });

    it("charges only the fee to a saved card", async () => {
      seat(
        held({
          stripePaymentIntentId: null,
          stripeSetupIntentId: "seti_1",
          stripeCustomerId: "cus_1",
          stripePaymentMethodId: "pm_1",
        })
      );
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      mockDepositDb.update.mockResolvedValue(held());
      mockStripe.chargeOffSession.mockResolvedValue({ id: "pi_fee", status: "succeeded" });
      await depositService.settleVisit("dep-123", { actor });
      expect(mockStripe.chargeOffSession).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ amountCents: 2_500 })
      );
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ upgradeFeeChargedCents: 2_500 }),
        })
      );
    });

    it("gives up the fee when told to", async () => {
      seat(held());
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      await depositService.settleVisit("dep-123", { actor, waiveFee: true });
      expect(mockStripe.cancelPaymentIntent).toHaveBeenCalledOnce();
      expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
    });

    it("goes back to held when Stripe refused the charge, so it can be tried again", async () => {
      seat(held());
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      const refused = new StripeOperationError(
        new Error("refused"),
        "StripeInvalidRequestError",
        false
      );
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(refused);
      mockStripe.retrievePaymentIntent.mockResolvedValue({ status: "requires_capture" });
      await expect(depositService.settleVisit("dep-123")).rejects.toBe(refused);
      expect(mockDepositDb.updateMany).toHaveBeenLastCalledWith({
        where: { id: "dep-123", status: "partial_refunded" },
        data: expect.objectContaining({
          status: "held",
          feeAmountCents: null,
          refundAmountCents: null,
        }),
      });
    });

    it("counts a charge that landed although its answer was lost", async () => {
      seat(held());
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(new Error("socket hang up"));
      mockStripe.retrievePaymentIntent.mockResolvedValue({ status: "succeeded" });
      await expect(depositService.settleVisit("dep-123")).resolves.toBeDefined();
      expect(mockDepositDb.updateMany).toHaveBeenCalledOnce();
    });
  });

  describe("confirmVisitCharge (#14805)", () => {
    const LONG_AGO = new Date(Date.now() - 60 * 60 * 1000);
    const charged = (overrides: Partial<Deposit> = {}) =>
      makeDeposit({
        status: "partial_refunded",
        amountCents: 10_000,
        stripePaymentIntentId: "pi_1",
        refundedAt: LONG_AGO,
        upgradeFeeCents: 2_500,
        upgradeFeeChargedCents: 2_500,
        feeAmountCents: 2_500,
        refundAmountCents: 7_500,
        ...overrides,
      });
    const savedCard = {
      stripePaymentIntentId: null,
      stripeSetupIntentId: "seti_1",
      stripeCustomerId: "cus_1",
      stripePaymentMethodId: "pm_1",
    };
    beforeEach(() => {
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      mockDepositDb.update.mockResolvedValue(charged());
    });
    afterEach(() => {
      mockDepositDb.findUnique.mockReset();
      mockDepositDb.updateMany.mockReset();
      mockDepositDb.update.mockReset();
    });
    const statuses = () =>
      mockDepositDb.updateMany.mock.calls.map(([call]) => call.data.status as string);

    it.each(["succeeded", "processing"])("leaves a charge that is %s alone", async (status) => {
      mockDepositDb.findUnique.mockResolvedValue(charged());
      mockStripe.retrievePaymentIntent.mockResolvedValue({ status });
      await depositService.confirmVisitCharge("dep-123");
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
      // Settled for good only once Stripe says so: a processing charge is asked about again (#14965).
      expect(mockDepositDb.update.mock.calls.map(([call]) => call.data)).toEqual(
        status === "succeeded" ? [{ upgradeFeeCheckedAt: expect.any(Date) }] : []
      );
    });

    it("does not touch a charge that may still be in flight, or another kind of partial refund", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(charged({ refundedAt: new Date() }));
      await depositService.confirmVisitCharge("dep-123");
      mockDepositDb.findUnique.mockResolvedValueOnce(charged({ upgradeFeeChargedCents: null }));
      await depositService.confirmVisitCharge("dep-123");
      expect(mockStripe.retrievePaymentIntent).not.toHaveBeenCalled();
    });

    it("charges the fee again when the first try never reached Stripe", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(charged()).mockResolvedValue({
        ...charged({ status: "held", upgradeFeeChargedCents: null }),
        reservation: { table: { upgradeFeeCents: 2_500 } },
      });
      mockStripe.retrievePaymentIntent.mockResolvedValue({ status: "requires_capture" });
      await depositService.confirmVisitCharge("dep-123");
      expect(statuses()).toEqual(["held", "partial_refunded"]);
      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledExactlyOnceWith(
        "pi_1",
        "dep-123:visitFee:2500",
        2_500
      );
    });

    it("writes the fee off when the hold is gone", async () => {
      mockDepositDb.findUnique.mockResolvedValue(charged());
      mockStripe.retrievePaymentIntent.mockResolvedValue({ status: "canceled" });
      await depositService.confirmVisitCharge("dep-123");
      expect(statuses()).toEqual(["uncollectable"]);
      expect(mockStripe.cancelPaymentIntent).not.toHaveBeenCalled();
    });

    it("cancels and writes off a saved-card charge that waits for the cardholder", async () => {
      mockDepositDb.findUnique.mockResolvedValue(
        charged({ ...savedCard, stripePaymentIntentId: "pi_fee" })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValue({ status: "requires_action" });
      await depositService.confirmVisitCharge("dep-123");
      expect(mockStripe.cancelPaymentIntent).toHaveBeenCalledOnce();
      expect(statuses()).toEqual(["uncollectable"]);
    });

    it("replays an unanswered saved-card charge with the key of the first try", async () => {
      mockDepositDb.findUnique.mockResolvedValue(charged(savedCard));
      mockStripe.chargeOffSession.mockResolvedValue({ id: "pi_fee", status: "succeeded" });
      await depositService.confirmVisitCharge("dep-123");
      expect(mockStripe.chargeOffSession).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          amountCents: 2_500,
          idempotencyKey: "dep-123:refundPartial:offsession:2500",
        })
      );
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
    });

    it("goes back to held when the replay is declined, so the sweep can retry and then give up", async () => {
      mockDepositDb.findUnique.mockResolvedValue(charged(savedCard));
      mockStripe.chargeOffSession.mockRejectedValueOnce(
        new StripeOperationError(new Error("declined"), "StripeCardError", false)
      );
      await expect(depositService.confirmVisitCharge("dep-123")).rejects.toThrow();
      expect(statuses()).toEqual(["held"]);
    });

    it("keeps the charge on record when a replay fails without saying what the first try did", async () => {
      mockDepositDb.findUnique.mockResolvedValue(charged(savedCard));
      mockStripe.chargeOffSession.mockRejectedValueOnce(
        new StripeOperationError(new Error("bad key"), "StripeAuthenticationError", false)
      );
      await expect(depositService.confirmVisitCharge("dep-123")).rejects.toThrow(
        DepositCaptureAmbiguousError
      );
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
    });

    it("never replays a saved-card charge once Stripe may have forgotten its key", async () => {
      mockDepositDb.findUnique.mockResolvedValue(
        charged({ ...savedCard, refundedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) })
      );
      await expect(depositService.confirmVisitCharge("dep-123")).rejects.toThrow(
        DepositCaptureAmbiguousError
      );
      expect(mockStripe.chargeOffSession).not.toHaveBeenCalled();
      // Reported once, then left to a person (#14965).
      expect(mockDepositDb.update).toHaveBeenCalledExactlyOnceWith({
        where: { id: "dep-123" },
        data: { upgradeFeeCheckedAt: expect.any(Date) },
      });
    });

    it.each([
      ["requires_capture", "held"],
      ["canceled", "uncollectable"],
    ])(
      "undoes a charge that is %s without calling it a refund in history (#14930)",
      async (status, to) => {
        mockDepositDb.findUnique.mockResolvedValue(charged());
        mockStripe.retrievePaymentIntent.mockResolvedValue({ status });
        await runWithVenueContext("venue-1", () =>
          depositService.confirmVisitCharge("dep-123").catch(() => {})
        );
        expect(mockEventDb.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            fromState: { depositStatus: "partial_refunded", upgradeFeeChargedCents: 2_500 },
            toState: { depositStatus: to },
          }),
        });
      }
    );

    it("refuses a cancel that would refund the released part out of the charged fee", async () => {
      mockDepositDb.findUnique.mockResolvedValue(charged());
      await expect(depositService.refundPartial("dep-123", 7_500)).rejects.toThrow(
        DepositConcurrentUpdateError
      );
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });
  });

  describe("CAS concurrency: two different actions on the same held deposit", () => {
    it("exactly one wins the race; the loser throws before calling Stripe", async () => {
      // Simulate: apply races refund on the same held deposit.
      // The winner's updateMany returns { count: 1 }; the loser's returns { count: 0 }.
      const heldDeposit = makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" });
      const appliedDeposit = makeDeposit({ status: "applied", appliedAt: new Date() });

      // Both reads see the same held row (concurrent fetch).
      mockDepositDb.findUnique
        .mockResolvedValueOnce(heldDeposit) // apply reads
        .mockResolvedValueOnce(heldDeposit) // refund reads
        .mockResolvedValueOnce(appliedDeposit); // apply's post-CAS fetch

      // apply wins the CAS; refund loses.
      mockDepositDb.updateMany
        .mockResolvedValueOnce({ count: 1 }) // apply wins
        .mockResolvedValueOnce({ count: 0 }); // refund loses

      mockStripe.capturePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "succeeded",
      });

      const applyPromise = depositService.apply("dep-123");
      const refundPromise = depositService.refund("dep-123");

      const [applyResult, refundError] = await Promise.allSettled([applyPromise, refundPromise]);

      expect(applyResult.status).toBe("fulfilled");
      expect(
        (applyResult as PromiseFulfilledResult<Awaited<ReturnType<typeof depositService.apply>>>)
          .value.status
      ).toBe("applied");

      expect(refundError.status).toBe("rejected");
      expect((refundError as PromiseRejectedResult).reason.message).toMatch(
        /conflict|lost.*race|concurrent/i
      );

      // Stripe called exactly once (the winner's capture); the loser never reached Stripe.
      expect(mockStripe.capturePaymentIntent).toHaveBeenCalledTimes(1);
      expect(mockStripe.cancelPaymentIntent).not.toHaveBeenCalled();
    });
  });

  describe("findGuestStripeCustomer", () => {
    it("scopes guestId lookup explicitly by venueId", async () => {
      mockGuestDb.findFirst.mockResolvedValueOnce({
        id: "guest-1",
        stripeCustomerId: "cus_1",
      });

      const result = await depositService.findGuestStripeCustomer("venue-1", {
        guestId: "guest-1",
      });

      expect(result).toEqual({ guestId: "guest-1", stripeCustomerId: "cus_1" });
      expect(mockGuestDb.findFirst).toHaveBeenCalledWith({
        where: { id: "guest-1", venueId: "venue-1" },
        select: { id: true, stripeCustomerId: true },
      });
      expect(mockGuestDb.findUnique).not.toHaveBeenCalled();
    });
  });

  describe("findGuestSavedPaymentMethod (#13694)", () => {
    const savedOn = (paymentMethodId: string, guestEmail: string | null) => ({
      stripePaymentMethodId: paymentMethodId,
      reservation: { guestEmail },
    });

    it("returns a saved method only from this venue's guest and reservations", async () => {
      mockGuestDb.findFirst.mockResolvedValueOnce({
        stripeCustomerId: "cus_1",
        email: "jane@example.com",
      });
      mockDepositDb.findMany.mockResolvedValueOnce([savedOn("pm_1", "Jane@Example.com")]);

      const result = await depositService.findGuestSavedPaymentMethod("venue-1", "guest-1");

      expect(result).toEqual({ customerId: "cus_1", paymentMethodId: "pm_1" });
      expect(mockGuestDb.findFirst).toHaveBeenCalledWith({
        where: { id: "guest-1", venueId: "venue-1" },
        select: { stripeCustomerId: true, email: true },
      });
      expect(mockDepositDb.findMany).toHaveBeenCalledWith({
        where: {
          stripeCustomerId: "cus_1",
          stripePaymentMethodId: { not: null },
          reservation: { venueId: "venue-1", guestId: "guest-1" },
        },
        orderBy: { createdAt: "desc" },
        select: { stripePaymentMethodId: true, reservation: { select: { guestEmail: true } } },
      });
    });

    it("skips a newer method saved on a booking made with another email", async () => {
      mockGuestDb.findFirst.mockResolvedValueOnce({
        stripeCustomerId: "cus_1",
        email: "jane@example.com",
      });
      mockDepositDb.findMany.mockResolvedValueOnce([
        savedOn("pm_other", "other@example.com"),
        savedOn("pm_none", null),
        savedOn("pm_own", "jane@example.com"),
      ]);

      const result = await depositService.findGuestSavedPaymentMethod("venue-1", "guest-1");

      expect(result?.paymentMethodId).toBe("pm_own");
    });

    it.each([
      ["no Stripe customer", null],
      ["no email", { stripeCustomerId: "cus_1", email: null }],
    ])("returns null when the guest has %s", async (_label, guest) => {
      mockGuestDb.findFirst.mockResolvedValueOnce(guest);

      expect(await depositService.findGuestSavedPaymentMethod("venue-1", "guest-1")).toBeNull();
      expect(mockDepositDb.findMany).not.toHaveBeenCalled();
    });
  });

  describe("ensureStripeCustomer", () => {
    it("guest with existing stripeCustomerId returns it directly without calling stripe.createCustomer", async () => {
      const guestWithCustomerId = {
        id: "guest-123",
        stripeCustomerId: "cus_existing_123",
      };
      mockGuestDb.findUnique.mockResolvedValueOnce(guestWithCustomerId);

      const result = await depositService.ensureStripeCustomer(
        "guest-123",
        "test@example.com",
        "Test Guest"
      );

      expect(result).toBe("cus_existing_123");
      expect(mockStripe.createCustomer).not.toHaveBeenCalled();
      expect(mockGuestDb.updateMany).not.toHaveBeenCalled();
    });

    it("guest with no stripeCustomerId creates a new Stripe customer with email, name, and guestId metadata", async () => {
      const guestWithoutCustomerId = {
        id: "guest-123",
        stripeCustomerId: null,
      };
      mockGuestDb.findUnique.mockResolvedValueOnce(guestWithoutCustomerId);
      mockStripe.createCustomer.mockResolvedValueOnce({
        id: "cus_new_456",
      });
      mockGuestDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await depositService.ensureStripeCustomer(
        "guest-123",
        "test@example.com",
        "Test Guest"
      );

      expect(mockStripe.createCustomer).toHaveBeenCalledWith({
        email: "test@example.com",
        name: "Test Guest",
        metadata: { guestId: "guest-123" },
      });
      expect(mockGuestDb.updateMany).toHaveBeenCalledWith({
        where: { id: "guest-123", stripeCustomerId: null },
        data: { stripeCustomerId: "cus_new_456" },
      });
      expect(result).toBe("cus_new_456");
    });

    it("returns the concurrently linked Stripe customer ID when CAS loses a race", async () => {
      mockGuestDb.findUnique
        .mockResolvedValueOnce({ id: "guest-123", stripeCustomerId: null })
        .mockResolvedValueOnce({ stripeCustomerId: "cus_winner" });
      mockStripe.createCustomer.mockResolvedValueOnce({ id: "cus_loser" });
      mockGuestDb.updateMany.mockResolvedValueOnce({ count: 0 });

      const result = await depositService.ensureStripeCustomer(
        "guest-123",
        "test@example.com",
        "Test Guest"
      );

      expect(mockGuestDb.updateMany).toHaveBeenCalledWith({
        where: { id: "guest-123", stripeCustomerId: null },
        data: { stripeCustomerId: "cus_loser" },
      });
      expect(result).toBe("cus_winner");
    });

    it("guest not found falls through to create-customer path without throwing", async () => {
      mockGuestDb.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      mockStripe.createCustomer.mockResolvedValueOnce({
        id: "cus_new_789",
      });
      mockGuestDb.updateMany.mockResolvedValueOnce({ count: 0 });

      const result = await depositService.ensureStripeCustomer(
        "guest-not-found",
        "new@example.com",
        "New Guest"
      );

      expect(mockStripe.createCustomer).toHaveBeenCalledWith({
        email: "new@example.com",
        name: "New Guest",
        metadata: { guestId: "guest-not-found" },
      });
      expect(mockGuestDb.updateMany).toHaveBeenCalledWith({
        where: { id: "guest-not-found", stripeCustomerId: null },
        data: { stripeCustomerId: "cus_new_789" },
      });
      expect(result).toBe("cus_new_789");
    });

    it("handles optional email and name parameters (not required)", async () => {
      const guestWithoutCustomerId = {
        id: "guest-minimal",
        stripeCustomerId: null,
      };
      mockGuestDb.findUnique.mockResolvedValueOnce(guestWithoutCustomerId);
      mockStripe.createCustomer.mockResolvedValueOnce({
        id: "cus_minimal_111",
      });
      mockGuestDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await depositService.ensureStripeCustomer("guest-minimal");

      expect(mockStripe.createCustomer).toHaveBeenCalledWith({
        email: undefined,
        name: undefined,
        metadata: { guestId: "guest-minimal" },
      });
      expect(result).toBe("cus_minimal_111");
    });
  });

  describe("a refund the bank sent back (#15129)", () => {
    const partial = {
      status: "partial_refunded",
      stripePaymentIntentId: "pi_1",
      refundAmountCents: 3000,
    } as const;
    const applied = { status: "applied", stripePaymentIntentId: "pi_1" } as const;
    const refundedAtStripe = (refundedCents: number) =>
      mockStripe.getChargeAmounts.mockResolvedValue({ capturedCents: 5000, refundedCents });
    const storedAs = (overrides: Partial<Deposit>) =>
      mockDepositDb.findUnique.mockResolvedValue(makeDeposit(overrides));

    beforeEach(() => {
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
    });
    afterEach(() => {
      mockDepositDb.findUnique.mockReset();
      mockDepositDb.updateMany.mockReset();
    });

    it.each<[string, Partial<Deposit>, number, object]>([
      ["a late cancellation", partial, 0, { refundOwedCents: 3000 }],
      ["one staff partly refunded by hand", partial, 1000, { refundOwedCents: 2000 }],
      [
        "a charged deposit",
        { ...applied, postCaptureRefundCents: 5000 },
        0,
        { refundOwedCents: 5000, postCaptureRefundCents: 5000 },
      ],
      [
        "a charged deposit whose refund was not recorded yet",
        applied,
        0,
        { refundOwedCents: 3000, postCaptureRefundCents: 3000 },
      ],
    ])("records what %s still owes", async (_case, stored, atStripe, data) => {
      storedAs(stored);
      refundedAtStripe(atStripe);

      await depositService.refreshRefundOwed("dep-123", 3000);

      expect(mockDepositDb.updateMany.mock.calls).toEqual([
        [{ where: { id: "dep-123", refundOwedCents: null, refundSettledCents: null }, data }],
      ]);
    });

    it.each<[string, Partial<Deposit>, number]>([
      ["a newer refund went through", partial, 3000],
      ["the visit's upgrade fee was kept", { ...partial, upgradeFeeChargedCents: 2000 }, 0],
      ["only a saved card's fee was charged", { ...partial, stripeSetupIntentId: "seti_1" }, 0],
      ["the deposit was forfeited", { ...applied, status: "forfeited" }, 0],
    ])("owes nothing when %s", async (_case, stored, atStripe) => {
      storedAs(stored);
      refundedAtStripe(atStripe);

      await depositService.refreshRefundOwed("dep-123", 3000);

      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
    });

    it("puts the failed refund in the reservation's history", async () => {
      storedAs(partial);
      refundedAtStripe(0);

      await runWithVenueContext("venue-1", () => depositService.refreshRefundOwed("dep-123", 3000));

      expect(mockEventDb.create).toHaveBeenCalledExactlyOnceWith({
        data: expect.objectContaining({
          kind: "deposit_transition",
          fromState: { depositStatus: "partial_refunded" },
          toState: { depositStatus: "refund_failed" },
        }),
      });
    });

    it("sends a charged deposit's refund again and clears what is owed", async () => {
      storedAs({ ...applied, postCaptureRefundCents: 5000, refundOwedCents: 4000 });
      mockStripe.getChargeAmounts
        .mockResolvedValueOnce({ capturedCents: 5000, refundedCents: 1000 })
        .mockResolvedValueOnce({ capturedCents: 5000, refundedCents: 5000 });
      mockStripe.countFailedDepositRefunds.mockResolvedValueOnce(2);

      await depositService.retryFailedRefund("dep-123");

      expect(mockStripe.createPartialRefund.mock.calls).toEqual([
        ["pi_1", 4000, "dep-123", "dep-123:retryRefund:4000:2"],
      ]);
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith({
        where: { id: "dep-123", refundOwedCents: 4000, refundSettledCents: null },
        data: { refundOwedCents: null },
      });
    });

    it("sends a late cancellation's refund again", async () => {
      storedAs({ ...partial, refundOwedCents: 3000 });
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({ id: "pi_1", status: "succeeded" });
      mockStripe.findDepositRefund.mockResolvedValueOnce(null);
      mockStripe.getChargeAmounts
        .mockResolvedValueOnce({ capturedCents: 5000, refundedCents: 0 })
        .mockResolvedValueOnce({ capturedCents: 5000, refundedCents: 3000 });
      mockStripe.countFailedDepositRefunds.mockResolvedValueOnce(1);

      await depositService.retryFailedRefund("dep-123");

      expect(mockStripe.createPartialRefund.mock.calls).toEqual([
        ["pi_1", 3000, "dep-123", "dep-123:refundPartial:refund:3000:1"],
      ]);
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith({
        where: { id: "dep-123", refundOwedCents: 3000, refundSettledCents: null },
        data: { refundOwedCents: null },
      });
    });

    it.each<[string, number | null]>([
      ["nothing is owed", null],
      ["staff refunded it by hand meanwhile", 5000],
    ])("sends nothing when %s", async (_case, refundOwedCents) => {
      storedAs({ ...applied, postCaptureRefundCents: 5000, refundOwedCents });
      refundedAtStripe(5000);

      await depositService.retryFailedRefund("dep-123");

      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });
  });

  describe("a returned refund the venue paid another way (#15136)", () => {
    const applied = {
      status: "applied",
      stripePaymentIntentId: "pi_1",
      postCaptureRefundCents: 5000,
    } as const;
    const refundedAtStripe = (refundedCents: number) =>
      mockStripe.getChargeAmounts.mockResolvedValue({ capturedCents: 5000, refundedCents });

    beforeEach(() => {
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
    });
    afterEach(() => {
      mockDepositDb.findUnique.mockReset();
      mockDepositDb.updateMany.mockReset();
    });

    it("clears what is owed, keeps the amount, and records who did it", async () => {
      mockDepositDb.findUnique.mockResolvedValue(
        makeDeposit({ ...applied, refundOwedCents: 4000, refundSettledCents: 1000 })
      );
      refundedAtStripe(0);

      await runWithVenueContext("venue-1", () =>
        depositService.settleRefundOutsideStripe("dep-123", 4000, {
          type: "staff",
          id: "admin-1",
        })
      );

      expect(mockDepositDb.updateMany.mock.calls).toEqual([
        [
          {
            where: {
              id: "dep-123",
              refundOwedCents: 4000,
              refundSettledCents: 1000,
              refundRetriedAt: null,
            },
            data: { refundOwedCents: null, refundSettledCents: 5000 },
          },
        ],
      ]);
      expect(mockEventDb.create).toHaveBeenCalledExactlyOnceWith({
        data: expect.objectContaining({
          actorId: "admin-1",
          fromState: { depositStatus: "refund_failed" },
          toState: { depositStatus: "refund_settled" },
        }),
      });
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it.each<[string, Partial<Deposit>, number, number]>([
      ["a resend got through first", { refundOwedCents: 5000 }, 5000, 1],
      ["the admin saw another amount", { refundOwedCents: 4000 }, 1000, 1],
      ["a resend is on its way", { refundOwedCents: 5000, refundRetriedAt: new Date() }, 0, 1],
      // The row reads the same, but a resend stamped it after Stripe was asked.
      ["a resend started meanwhile", { refundOwedCents: 5000 }, 0, 0],
    ])("refuses when %s", async (_case, stored, atStripe, count) => {
      let row = makeDeposit({ ...applied, ...stored });
      mockDepositDb.findUnique.mockImplementation((async () => row) as never);
      refundedAtStripe(atStripe);
      mockDepositDb.updateMany.mockImplementation((async ({ data }: { data: Partial<Deposit> }) => {
        if (count) row = { ...row, ...data };
        return { count };
      }) as never);

      await expect(depositService.settleRefundOutsideStripe("dep-123", 5000)).rejects.toThrow(
        DepositConcurrentUpdateError
      );

      const written = mockDepositDb.updateMany.mock.calls.map(([call]) => call.data);
      if (count) expect(JSON.stringify(written)).not.toContain("refundSettledCents");
    });

    it("sends nothing when it was marked as paid just before the resend", async () => {
      mockDepositDb.findUnique.mockResolvedValue(
        makeDeposit({ ...applied, refundOwedCents: 5000 })
      );
      refundedAtStripe(0);
      mockDepositDb.updateMany.mockResolvedValue({ count: 0 });

      await expect(depositService.retryFailedRefund("dep-123")).rejects.toThrow(
        DepositConcurrentUpdateError
      );

      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("lets it be marked as paid at once when the resend failed too", async () => {
      mockDepositDb.findUnique.mockResolvedValue(
        makeDeposit({ ...applied, refundOwedCents: 5000 })
      );
      refundedAtStripe(0);

      await depositService.retryFailedRefund("dep-123");

      const stamps = mockDepositDb.updateMany.mock.calls.map(([call]) => call.data);
      expect(stamps).toEqual([{ refundRetriedAt: expect.any(Date) }, { refundRetriedAt: null }]);
    });

    it.each([
      ["unlocks it at once when Stripe clearly refuses", "StripeInvalidRequestError", 2],
      // The refund may have gone through, so nobody may count it as paid another way yet.
      ["keeps it locked when Stripe's answer is unclear", "StripeAPIError", 1],
      [
        "keeps it locked on a rate limit, which can follow a lost answer",
        "StripeRateLimitError",
        1,
      ],
    ])("%s (#15153)", async (_case, stripeType, writes) => {
      mockDepositDb.findUnique.mockResolvedValue(
        makeDeposit({ ...applied, refundOwedCents: 5000 })
      );
      refundedAtStripe(0);
      const refusal = new StripeOperationError(new Error("no"), stripeType, false);
      mockStripe.createPartialRefund.mockRejectedValueOnce(refusal);

      await expect(depositService.retryFailedRefund("dep-123")).rejects.toBe(refusal);

      const calls = mockDepositDb.updateMany.mock.calls.map(([call]) => call);
      const claimed = calls[0]!.data.refundRetriedAt;
      expect(claimed).toBeInstanceOf(Date);
      expect(calls.slice(1)).toEqual(
        writes === 2
          ? [
              {
                where: { id: "dep-123", refundRetriedAt: claimed },
                data: { refundRetriedAt: null },
              },
            ]
          : []
      );
    });

    it("does not owe it again when the bank's notice is repeated", async () => {
      mockDepositDb.findUnique.mockResolvedValue(
        makeDeposit({ ...applied, refundSettledCents: 5000 })
      );
      refundedAtStripe(0);

      await depositService.refreshRefundOwed("dep-123", 5000);

      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
    });

    it("sends only the part that was not paid another way", async () => {
      mockDepositDb.findUnique.mockResolvedValue(
        makeDeposit({ ...applied, refundOwedCents: 2000, refundSettledCents: 3000 })
      );
      refundedAtStripe(0);

      await depositService.retryFailedRefund("dep-123");

      expect(mockStripe.createPartialRefund.mock.calls.map((call) => call[1])).toEqual([2000]);
    });

    it("sends nothing when the cancellation is tried again", async () => {
      mockDepositDb.findUnique.mockResolvedValue(
        makeDeposit({
          status: "partial_refunded",
          stripePaymentIntentId: "pi_1",
          refundAmountCents: 3000,
          refundSettledCents: 3000,
        })
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({ id: "pi_1", status: "succeeded" });
      mockStripe.findDepositRefund.mockResolvedValueOnce(null);
      refundedAtStripe(0);

      await depositService.refundPartial("dep-123", 3000);

      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("leaves it out when more of the deposit is refunded later", async () => {
      mockDepositDb.findUnique.mockResolvedValue(
        makeDeposit({ ...applied, postCaptureRefundCents: 3000, refundSettledCents: 3000 })
      );
      mockStripe.findDepositRefund.mockResolvedValueOnce(null);
      refundedAtStripe(0);

      await depositService.refundCaptured("dep-123", 5000);

      expect(mockStripe.createPartialRefund.mock.calls.map((call) => call[1])).toEqual([2000]);
      // The guest is due all of it, whichever way it was paid.
      expect(mockDepositDb.updateMany.mock.lastCall![0].data).toEqual({
        postCaptureRefundCents: 5000,
      });
    });
  });

  describe("deposit_transition events (#6937)", () => {
    const inVenue = <T>(fn: () => Promise<T>) => runWithVenueContext("venue-1", fn);

    const eventFor = (from: string, to: string, actor = { type: "system", id: "unattributed" }) =>
      expect.objectContaining({
        data: expect.objectContaining({
          reservationId: "res-123",
          venueId: "venue-1",
          kind: "deposit_transition",
          actorType: actor.type,
          actorId: actor.id,
          fromState: { depositStatus: from },
          toState: { depositStatus: to },
        }),
      });

    it("records the fee charged after a visit, so history does not read as a refund (#14805)", async () => {
      const deposit = makeDeposit({
        status: "held",
        stripePaymentIntentId: "pi_1",
        upgradeFeeCents: 2_500,
      });
      mockDepositDb.findUnique.mockResolvedValue({
        ...deposit,
        reservation: { table: { upgradeFeeCents: 2_500 } },
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      await inVenue(() => depositService.settleVisit("dep-123", {}));

      expect(mockEventDb.create).toHaveBeenCalledExactlyOnceWith({
        data: expect.objectContaining({
          toState: { depositStatus: "partial_refunded", upgradeFeeChargedCents: 2_500 },
        }),
      });
      mockDepositDb.findUnique.mockReset();
    });

    it("hold writes one event attributed to the stripe webhook", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "pending" }));
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      await inVenue(() => depositService.hold("dep-123", "pi_test_123"));

      expect(mockEventDb.create).toHaveBeenCalledTimes(1);
      expect(mockEventDb.create).toHaveBeenCalledWith(
        eventFor("pending", "held", { type: "system", id: "stripe-webhook" })
      );
    });

    it("hold writes no event when the CAS is lost", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "pending" }));
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 });

      await inVenue(() => depositService.hold("dep-123", "pi_test_123"));

      expect(mockEventDb.create).not.toHaveBeenCalled();
    });

    it("writes no event for an invalid transition", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "held" }));

      await expect(inVenue(() => depositService.hold("dep-123", "pi_test_123"))).rejects.toThrow();

      expect(mockEventDb.create).not.toHaveBeenCalled();
    });

    it("refund writes one event, system-attributed unless the webhook skips the Stripe cancel", async () => {
      mockDepositDb.findUnique.mockResolvedValue(makeDeposit({ status: "held" }));
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });

      await inVenue(() => depositService.refund("dep-123"));
      await inVenue(() => depositService.refund("dep-123", { skipStripeCancel: true }));

      expect(mockEventDb.create).toHaveBeenCalledTimes(2);
      expect(mockEventDb.create).toHaveBeenNthCalledWith(1, eventFor("held", "refunded"));
      expect(mockEventDb.create).toHaveBeenNthCalledWith(
        2,
        eventFor("held", "refunded", { type: "system", id: "stripe-webhook" })
      );
    });

    it("refund writes no event and throws when the CAS is lost", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "held" }));
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(inVenue(() => depositService.refund("dep-123"))).rejects.toThrow();

      expect(mockEventDb.create).not.toHaveBeenCalled();
    });

    it("expireAuthorization writes one held -> uncollectable event", async () => {
      mockDepositDb.findUnique.mockResolvedValue(makeDeposit({ status: "held" }));
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      await inVenue(() => depositService.expireAuthorization("dep-123"));

      expect(mockEventDb.create).toHaveBeenCalledTimes(1);
      expect(mockEventDb.create).toHaveBeenCalledWith(
        eventFor("held", "uncollectable", { type: "system", id: "stripe-webhook" })
      );
    });

    it("apply and forfeit each write one event", async () => {
      mockDepositDb.findUnique.mockResolvedValue(makeDeposit({ status: "held" }));
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });

      await inVenue(() => depositService.apply("dep-123"));
      await inVenue(() => depositService.forfeit("dep-123", "no_show"));

      expect(mockEventDb.create).toHaveBeenCalledTimes(2);
      expect(mockEventDb.create).toHaveBeenNthCalledWith(1, eventFor("held", "applied"));
      expect(mockEventDb.create).toHaveBeenNthCalledWith(2, eventFor("held", "forfeited"));
    });

    it("refundPartial writes one held -> partial_refunded event", async () => {
      mockDepositDb.findUnique.mockResolvedValue(makeDeposit({ status: "held" }));
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      await inVenue(() => depositService.refundPartial("dep-123", 2000));

      expect(mockEventDb.create).toHaveBeenCalledTimes(1);
      expect(mockEventDb.create).toHaveBeenCalledWith(eventFor("held", "partial_refunded"));
    });

    it("a Stripe-failure rollback writes its own applied -> held event", async () => {
      mockDepositDb.findUnique.mockResolvedValue(
        makeDeposit({ status: "held", stripePaymentIntentId: "pi_test_123" })
      );
      mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
      mockStripe.capturePaymentIntent.mockRejectedValueOnce(
        new StripeOperationError(new Error("stripe boom"), "StripeInvalidRequestError", false)
      );
      mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      await expect(inVenue(() => depositService.apply("dep-123"))).rejects.toThrow(/stripe boom/);

      expect(mockEventDb.create).toHaveBeenCalledTimes(2);
      expect(mockEventDb.create).toHaveBeenNthCalledWith(1, eventFor("held", "applied"));
      expect(mockEventDb.create).toHaveBeenNthCalledWith(2, eventFor("applied", "held"));
    });

    it("writes no event outside a venue context (null venue id)", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(makeDeposit({ status: "pending" }));
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      await depositService.hold("dep-123", "pi_test_123");

      expect(mockEventDb.create).not.toHaveBeenCalled();
    });
  });

  describe("markCaptured and refundCaptured (#12878)", () => {
    it("handles concurrent payment_intent.succeeded deliveries cleanly when hold() sees already-applied row", async () => {
      mockDepositDb.findUnique
        .mockResolvedValueOnce(makeDeposit({ status: "pending" }))
        .mockResolvedValueOnce(makeDeposit({ status: "applied" }))
        .mockResolvedValueOnce(makeDeposit({ status: "applied" }));

      const changed = await depositService.markCaptured("dep-123", "pi_auto_1");

      expect(changed).toBe(false);
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
    });

    it("refundCaptured returns early when postCaptureRefundCents already covers targetCents", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(
        makeDeposit({
          status: "applied",
          amountCents: 5000,
          postCaptureRefundCents: 5000,
          stripePaymentIntentId: "pi_auto_1",
        })
      );

      const res = await depositService.refundCaptured("dep-123");

      expect(res).toEqual({ refundedCents: 0 });
      expect(mockStripe.findDepositRefund).not.toHaveBeenCalled();
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("refundCaptured checks Stripe ground truth so redelivered hold-loss webhooks past 24h TTL never double-refund", async () => {
      const applied = makeDeposit({
        status: "applied",
        amountCents: 5000,
        postCaptureRefundCents: null,
        stripePaymentIntentId: "pi_auto_1",
      });
      mockDepositDb.findUnique
        .mockResolvedValueOnce(applied)
        .mockResolvedValueOnce(applied)
        .mockResolvedValueOnce({ ...applied, postCaptureRefundCents: 5000 });
      mockStripe.findDepositRefund.mockResolvedValueOnce(null);
      mockStripe.getChargeAmounts.mockResolvedValueOnce({
        capturedCents: 5000,
        refundedCents: 5000,
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const res = await depositService.refundCaptured("dep-123");

      expect(res).toEqual({ refundedCents: 0 });
      expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
    });

    it("refundCaptured caps refund at remaining refundable charge amount and records postCaptureRefundCents", async () => {
      const applied = makeDeposit({
        status: "applied",
        amountCents: 5000,
        postCaptureRefundCents: null,
        stripePaymentIntentId: "pi_auto_1",
      });
      mockDepositDb.findUnique
        .mockResolvedValueOnce(applied)
        .mockResolvedValueOnce(applied)
        .mockResolvedValueOnce({ ...applied, postCaptureRefundCents: 5000 });
      mockStripe.findDepositRefund.mockResolvedValueOnce(null);
      mockStripe.getChargeAmounts.mockResolvedValueOnce({
        capturedCents: 5000,
        refundedCents: 0,
      });
      mockStripe.countFailedDepositRefunds.mockResolvedValueOnce(0);
      mockStripe.createPartialRefund.mockResolvedValueOnce({
        id: "re_auto_1",
        status: "succeeded",
        amount: 5000,
      });
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

      const res = await depositService.refundCaptured("dep-123", 5000, "cancelRefund");

      expect(res).toEqual({ refundedCents: 5000 });
      expect(mockStripe.createPartialRefund).toHaveBeenCalledWith(
        "pi_auto_1",
        5000,
        "dep-123",
        "dep-123:cancelRefund:5000"
      );
    });
  });
});

describe("calculateDepositAmount", () => {
  it("multiplies depositAmountCents by partySize for per_person type", () => {
    const venue = makeVenueDepositConfig({ depositType: "per_person", depositAmountCents: 1000 });
    expect(calculateDepositAmount(venue, 4)).toBe(4000);
  });

  it("returns depositAmountCents unchanged for flat type", () => {
    const venue = makeVenueDepositConfig({ depositType: "flat", depositAmountCents: 5000 });
    expect(calculateDepositAmount(venue, 4)).toBe(5000);
  });

  it("returns zero when depositAmountCents is null", () => {
    const venue = makeVenueDepositConfig({ depositType: "flat", depositAmountCents: null });
    expect(calculateDepositAmount(venue, 3)).toBe(0);
  });

  it("returns zero when depositAmountCents is null and type is per_person", () => {
    const venue = makeVenueDepositConfig({ depositType: "per_person", depositAmountCents: null });
    expect(calculateDepositAmount(venue, 3)).toBe(0);
  });

  it("returns zero for per_person with zero party size", () => {
    const venue = makeVenueDepositConfig({ depositType: "per_person", depositAmountCents: 1000 });
    expect(calculateDepositAmount(venue, 0)).toBe(0);
  });

  it("handles large party sizes correctly for per_person", () => {
    const venue = makeVenueDepositConfig({ depositType: "per_person", depositAmountCents: 500 });
    expect(calculateDepositAmount(venue, 100)).toBe(50000);
  });

  // MONEY PATH: the service charge and the widget display must never diverge.
  // This asserts the backend's calculateDepositAmount(venue, partySize) and the
  // widget's quoteDeposit(depositConfig, partySize) — the exact function the
  // booking widget imports — agree on the same inputs, for both pricing tiers.
  it.each([
    ["per_person", 1000, 4],
    ["per_person", 500, 1],
    ["flat", 5000, 3],
    ["flat", 0, 2],
  ] as const)(
    "service charge matches widget quote for depositType=%s amountCents=%s partySize=%s",
    (depositType, amountCents, partySize) => {
      const venue = { depositType, depositAmountCents: amountCents };
      const serviceCharge = calculateDepositAmount(venue, partySize);
      const widgetQuote = quoteDeposit({ depositType, amountCents }, partySize);
      expect(serviceCharge).toBe(widgetQuote);
    }
  );

  it("adds table upgradeFeeCents to flat and per_person deposits (#12876)", () => {
    expect(
      calculateDepositAmount({ depositType: "flat", depositAmountCents: 2500 }, 4, {
        tableUpgradeFeeCents: 1500,
      })
    ).toBe(4000);
    expect(
      calculateDepositAmount({ depositType: "per_person", depositAmountCents: 1000 }, 4, {
        tableUpgradeFeeCents: 1500,
      })
    ).toBe(5500);
  });

  it("charges only tableUpgradeFeeCents when baseApplies is false (#12876)", () => {
    expect(
      calculateDepositAmount({ depositType: "flat", depositAmountCents: 2500 }, 4, {
        baseApplies: false,
        tableUpgradeFeeCents: 1500,
      })
    ).toBe(1500);
  });

  it("rejects negative or non-integer tableUpgradeFeeCents (#12876)", () => {
    expect(() =>
      calculateDepositAmount({ depositType: "flat", depositAmountCents: 2500 }, 2, {
        tableUpgradeFeeCents: -100,
      })
    ).toThrow(/upgrade/i);
    expect(() =>
      calculateDepositAmount({ depositType: "flat", depositAmountCents: 2500 }, 2, {
        tableUpgradeFeeCents: 12.5,
      })
    ).toThrow(/upgrade/i);
    expect(() =>
      calculateDepositAmount({ depositType: "flat", depositAmountCents: 2500 }, 2, {
        tableUpgradeFeeCents: Number.NaN,
      })
    ).toThrow(/upgrade/i);
  });
});

describe("SetupIntent card-on-file deposits (#12870)", () => {
  let depositService: DepositService;
  let mockStripe: ReturnType<typeof createMockStripe>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockDepositDb.findUniqueOrThrow.mockResolvedValue({ reservationId: "res-123" });
    mockStripe = createMockStripe();
    depositService = new DepositService(mockStripe);
    setDepositServiceLogger({ error: vi.fn() });
  });

  it("shouldUseSetupIntent is true strictly beyond 6 days and false at or within 6 days", () => {
    const now = new Date("2026-12-20T12:00:00.000Z");
    const exactlySixDays = new Date(now.getTime() + SETUP_INTENT_THRESHOLD_MS);
    const fiveDays = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000);
    const sixDaysPlusOneMs = new Date(now.getTime() + SETUP_INTENT_THRESHOLD_MS + 1);
    const tenDays = new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000);

    expect(shouldUseSetupIntent(fiveDays, now)).toBe(false);
    expect(shouldUseSetupIntent(exactlySixDays, now)).toBe(false);
    expect(shouldUseSetupIntent(sixDaysPlusOneMs, now)).toBe(true);
    expect(shouldUseSetupIntent(tenDays, now)).toBe(true);
  });

  it("holdSetupIntent transitions pending -> held with payment method id and is idempotent on concurrent CAS loss", async () => {
    const pendingSetup = makeDeposit({
      status: "pending",
      stripeSetupIntentId: "seti_123",
      stripeCustomerId: "cus_123",
    });
    mockDepositDb.findUnique.mockResolvedValue(pendingSetup);
    mockDepositDb.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const first = await runWithVenueContext("venue-1", () =>
      depositService.holdSetupIntent("dep-123", "seti_123", "pm_saved_1", "cus_123")
    );
    const second = await runWithVenueContext("venue-1", () =>
      depositService.holdSetupIntent("dep-123", "seti_123", "pm_saved_1", "cus_123")
    );

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(mockDepositDb.updateMany).toHaveBeenCalledWith({
      where: { id: "dep-123", status: "pending" },
      data: expect.objectContaining({
        status: "held",
        stripeSetupIntentId: "seti_123",
        stripePaymentMethodId: "pm_saved_1",
        stripeCustomerId: "cus_123",
      }),
    });
  });

  it("refund releases a SetupIntent-backed deposit cleanly with zero Stripe charge or cancel call", async () => {
    const heldSetup = makeDeposit({
      status: "held",
      stripeSetupIntentId: "seti_123",
      stripePaymentMethodId: "pm_saved_1",
      stripeCustomerId: "cus_123",
    });
    mockDepositDb.findUnique
      .mockResolvedValueOnce(heldSetup)
      .mockResolvedValueOnce({ ...heldSetup, status: "refunded", refundedAt: new Date() });
    mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });

    const refunded = await runWithVenueContext("venue-1", () => depositService.refund("dep-123"));

    expect(refunded.status).toBe("refunded");
    expect(mockStripe.cancelPaymentIntent).not.toHaveBeenCalled();
    expect(mockStripe.chargeOffSession).not.toHaveBeenCalled();
  });

  it("forfeit charges the full deposit off-session with deterministic idempotency key and saves the PI id", async () => {
    const heldSetup = makeDeposit({
      status: "held",
      amountCents: 5000,
      stripeSetupIntentId: "seti_123",
      stripePaymentMethodId: "pm_saved_1",
      stripeCustomerId: "cus_123",
    });
    mockDepositDb.findUnique
      .mockResolvedValueOnce(heldSetup)
      .mockResolvedValueOnce({ ...heldSetup, status: "forfeited", forfeitedAt: new Date() });
    mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
    mockDepositDb.update.mockResolvedValueOnce({
      ...heldSetup,
      status: "forfeited",
      stripePaymentIntentId: "pi_off_1",
    });
    mockStripe.chargeOffSession.mockResolvedValueOnce({
      id: "pi_off_1",
      status: "succeeded",
      clientSecret: "pi_off_1_secret",
    });

    const result = await runWithVenueContext("venue-1", () =>
      depositService.forfeit("dep-123", "no_show")
    );

    expect(result.status).toBe("forfeited");
    expect(result.stripePaymentIntentId).toBe("pi_off_1");
    expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
    expect(mockStripe.chargeOffSession).toHaveBeenCalledWith({
      amountCents: 5000,
      currency: "usd",
      customerId: "cus_123",
      paymentMethodId: "pm_saved_1",
      reservationId: "res-123",
      metadata: { depositId: "dep-123", action: "forfeit", forfeitOrigin: "no_show" },
      idempotencyKey: "dep-123:forfeit:offsession",
    });
    expect(mockDepositDb.update).toHaveBeenCalledWith({
      where: { id: "dep-123" },
      data: { stripePaymentIntentId: "pi_off_1" },
    });
  });

  it("writes a saved card off, uncharged, in a currency we do not charge (#15104)", async () => {
    const heldSetup = makeDeposit({
      status: "held",
      currency: "kwd",
      stripeSetupIntentId: "seti_123",
      stripePaymentMethodId: "pm_saved_1",
      stripeCustomerId: "cus_123",
    });
    mockDepositDb.findUnique.mockResolvedValue(heldSetup);
    mockDepositDb.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      runWithVenueContext("venue-1", () => depositService.forfeit("dep-123", "no_show"))
    ).rejects.toThrow(DepositWrittenOffUncollectableError);

    expect(mockStripe.chargeOffSession).not.toHaveBeenCalled();
    expect(mockDepositDb.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "uncollectable" }) })
    );
    mockDepositDb.findUnique.mockReset();
    mockDepositDb.updateMany.mockReset();
  });

  it("forfeit rolls back to held when off-session charge fails permanently with StripeCardError", async () => {
    const heldSetup = makeDeposit({
      status: "held",
      stripeSetupIntentId: "seti_123",
      stripePaymentMethodId: "pm_saved_1",
      stripeCustomerId: "cus_123",
    });
    mockDepositDb.findUnique
      .mockResolvedValueOnce(heldSetup)
      .mockResolvedValueOnce({ ...heldSetup, status: "forfeited", forfeitedAt: new Date() });
    mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
    mockStripe.chargeOffSession.mockRejectedValueOnce(
      new StripeOperationError(new Error("Card declined"), "StripeCardError", false)
    );

    await expect(
      runWithVenueContext("venue-1", () => depositService.forfeit("dep-123", "no_show"))
    ).rejects.toThrow("Card declined");

    expect(mockDepositDb.updateMany).toHaveBeenLastCalledWith({
      where: { id: "dep-123", status: "forfeited" },
      data: expect.objectContaining({ status: "held", forfeitedAt: null }),
    });
  });

  it("forfeit leaves row forfeited and throws DepositCaptureAmbiguousError on transient StripeConnectionError", async () => {
    const heldSetup = makeDeposit({
      status: "held",
      stripeSetupIntentId: "seti_123",
      stripePaymentMethodId: "pm_saved_1",
      stripeCustomerId: "cus_123",
    });
    mockDepositDb.findUnique
      .mockResolvedValueOnce(heldSetup)
      .mockResolvedValueOnce({ ...heldSetup, status: "forfeited", forfeitedAt: new Date() });
    mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
    mockStripe.chargeOffSession.mockRejectedValueOnce(
      new StripeOperationError(new Error("Connection reset"), "StripeConnectionError", true)
    );

    await expect(
      runWithVenueContext("venue-1", () => depositService.forfeit("dep-123", "no_show"))
    ).rejects.toBeInstanceOf(DepositCaptureAmbiguousError);

    expect(mockDepositDb.updateMany).toHaveBeenCalledTimes(1);
  });

  it("refundPartial on a SetupIntent deposit charges ONLY the late fee off-session with no refund leg", async () => {
    const heldSetup = makeDeposit({
      status: "held",
      amountCents: 5000,
      stripeSetupIntentId: "seti_123",
      stripePaymentMethodId: "pm_saved_1",
      stripeCustomerId: "cus_123",
    });
    mockDepositDb.findUnique.mockResolvedValueOnce(heldSetup).mockResolvedValueOnce({
      ...heldSetup,
      status: "partial_refunded",
      feeAmountCents: 2000,
      refundAmountCents: 3000,
    });
    mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
    mockDepositDb.update.mockResolvedValueOnce({
      ...heldSetup,
      status: "partial_refunded",
      stripePaymentIntentId: "pi_off_fee",
    });
    mockStripe.chargeOffSession.mockResolvedValueOnce({
      id: "pi_off_fee",
      status: "succeeded",
      clientSecret: "pi_off_fee_secret",
    });

    // $50 deposit, $30 refunded => $20 fee charged off-session directly
    const result = await runWithVenueContext("venue-1", () =>
      depositService.refundPartial("dep-123", 3000)
    );

    expect(result.status).toBe("partial_refunded");
    expect(result.stripePaymentIntentId).toBe("pi_off_fee");
    expect(mockStripe.chargeOffSession).toHaveBeenCalledWith({
      amountCents: 2000,
      currency: "usd",
      customerId: "cus_123",
      paymentMethodId: "pm_saved_1",
      reservationId: "res-123",
      metadata: { depositId: "dep-123", action: "refundPartial" },
      idempotencyKey: "dep-123:refundPartial:offsession:2000",
    });
    expect(mockStripe.capturePaymentIntent).not.toHaveBeenCalled();
    expect(mockStripe.createPartialRefund).not.toHaveBeenCalled();
  });

  it("apply charges the full SetupIntent deposit off-session (e.g. >6d paid table upgrade), persists and returns stripePaymentIntentId", async () => {
    const heldSetup = makeDeposit({
      status: "held",
      amountCents: 4000,
      stripeSetupIntentId: "seti_upgrade_1",
      stripePaymentMethodId: "pm_saved_1",
      stripeCustomerId: "cus_123",
    });
    mockDepositDb.findUnique
      .mockResolvedValueOnce(heldSetup)
      .mockResolvedValueOnce({ ...heldSetup, status: "applied", appliedAt: new Date() });
    mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
    mockDepositDb.update.mockResolvedValueOnce({
      ...heldSetup,
      status: "applied",
      stripePaymentIntentId: "pi_off_apply",
    });
    mockStripe.chargeOffSession.mockResolvedValueOnce({
      id: "pi_off_apply",
      status: "succeeded",
      clientSecret: "pi_off_apply_secret",
    });

    const result = await runWithVenueContext("venue-1", () => depositService.apply("dep-123"));

    expect(result.status).toBe("applied");
    expect(result.stripePaymentIntentId).toBe("pi_off_apply");
    expect(mockStripe.chargeOffSession).toHaveBeenCalledWith({
      amountCents: 4000,
      currency: "usd",
      customerId: "cus_123",
      paymentMethodId: "pm_saved_1",
      reservationId: "res-123",
      metadata: { depositId: "dep-123", action: "apply" },
      idempotencyKey: "dep-123:apply:offsession",
    });
    expect(mockDepositDb.update).toHaveBeenCalledWith({
      where: { id: "dep-123" },
      data: { stripePaymentIntentId: "pi_off_apply" },
    });
  });

  it("persists stripePaymentIntentId BEFORE throwing DepositCaptureAmbiguousError when chargeOffSession returns processing", async () => {
    const heldSetup = makeDeposit({
      status: "held",
      amountCents: 5000,
      stripeSetupIntentId: "seti_123",
      stripePaymentMethodId: "pm_saved_1",
      stripeCustomerId: "cus_123",
    });
    mockDepositDb.findUnique
      .mockResolvedValueOnce(heldSetup)
      .mockResolvedValueOnce({ ...heldSetup, status: "forfeited", forfeitedAt: new Date() });
    mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
    mockDepositDb.update.mockResolvedValueOnce({
      ...heldSetup,
      status: "forfeited",
      stripePaymentIntentId: "pi_off_async",
    });
    mockStripe.chargeOffSession.mockResolvedValueOnce({
      id: "pi_off_async",
      status: "processing",
      clientSecret: "pi_off_async_secret",
    });

    await expect(
      runWithVenueContext("venue-1", () => depositService.forfeit("dep-123", "no_show"))
    ).rejects.toBeInstanceOf(DepositCaptureAmbiguousError);

    expect(mockDepositDb.update).toHaveBeenCalledWith({
      where: { id: "dep-123" },
      data: { stripePaymentIntentId: "pi_off_async" },
    });
  });

  it("verifyCaptureCompleted fails closed for a SetupIntent deposit with no PI when allowRecapture is false, replays when true, and verifies persisted async PIs", async () => {
    const unpersistedSetup = makeDeposit({
      status: "forfeited",
      forfeitOrigin: "no_show",
      amountCents: 5000,
      stripePaymentIntentId: null,
      stripeSetupIntentId: "seti_123",
      stripePaymentMethodId: "pm_saved_1",
      stripeCustomerId: "cus_123",
    });

    // allowRecapture: false -> must NOT claim succeeded or charge again
    mockDepositDb.findUnique.mockResolvedValueOnce(unpersistedSetup);
    expect(
      await runWithVenueContext("venue-1", () =>
        depositService.verifyCaptureCompleted("dep-123", "forfeited", "forfeitedAt", false)
      )
    ).toBe("failed");
    expect(mockStripe.chargeOffSession).not.toHaveBeenCalled();

    // allowRecapture: true on no_show forfeit -> replays deterministic key and persists PI
    mockDepositDb.findUnique.mockResolvedValueOnce(unpersistedSetup);
    mockStripe.chargeOffSession.mockResolvedValueOnce({
      id: "pi_off_replayed",
      status: "succeeded",
      clientSecret: "pi_off_replayed_secret",
    });
    mockDepositDb.update.mockResolvedValueOnce({
      ...unpersistedSetup,
      stripePaymentIntentId: "pi_off_replayed",
    });
    expect(
      await runWithVenueContext("venue-1", () =>
        depositService.verifyCaptureCompleted("dep-123", "forfeited", "forfeitedAt", true)
      )
    ).toBe("recaptured");
    expect(mockStripe.chargeOffSession).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: "dep-123:forfeit:offsession" })
    );
    expect(mockDepositDb.update).toHaveBeenCalledWith({
      where: { id: "dep-123" },
      data: { stripePaymentIntentId: "pi_off_replayed" },
    });

    // Persisted async PI from earlier "processing" attempt -> retrieves ground truth
    mockDepositDb.findUnique.mockResolvedValueOnce({
      ...unpersistedSetup,
      stripePaymentIntentId: "pi_off_async",
    });
    mockStripe.retrievePaymentIntent.mockResolvedValueOnce({
      id: "pi_off_async",
      status: "succeeded",
    });
    expect(
      await runWithVenueContext("venue-1", () =>
        depositService.verifyCaptureCompleted("dep-123", "forfeited", "forfeitedAt", false)
      )
    ).toBe("succeeded");
    expect(mockStripe.retrievePaymentIntent).toHaveBeenCalledWith("pi_off_async");
  });
});
