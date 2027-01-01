import { describe, it, expect, vi, beforeEach } from "vitest";

// Use vi.hoisted so these refs are available inside the vi.mock factory
const { mockStripeCtor, mockPaymentIntents, mockSetupIntents, mockCustomers, mockRefunds } =
  vi.hoisted(() => ({
    mockStripeCtor: vi.fn(),
    mockPaymentIntents: {
      create: vi.fn(),
      capture: vi.fn(),
      cancel: vi.fn(),
      retrieve: vi.fn(),
    },
    mockSetupIntents: {
      create: vi.fn(),
      cancel: vi.fn(),
    },
    mockCustomers: {
      create: vi.fn(),
    },
    mockRefunds: {
      create: vi.fn(),
      list: vi.fn(),
    },
  }));

vi.mock("stripe", () => {
  class MockStripe {
    paymentIntents = mockPaymentIntents;
    setupIntents = mockSetupIntents;
    customers = mockCustomers;
    refunds = mockRefunds;
    constructor(_key: string, _config?: unknown) {
      mockStripeCtor(_key, _config);
    }
  }
  return { default: MockStripe };
});

import { StripeService } from "./stripe.js";

describe("StripeService", () => {
  let stripeService: StripeService;

  beforeEach(() => {
    vi.clearAllMocks();
    stripeService = new StripeService("sk_test_fake_key");
  });

  describe("client timeout (#15644)", () => {
    it("builds the SDK with a timeout below the 60s job lease", async () => {
      mockPaymentIntents.retrieve.mockResolvedValue({ id: "pi_1" });
      await stripeService.retrievePaymentIntent("pi_1").catch(() => undefined);
      const config = mockStripeCtor.mock.calls[0]?.[1] as
        { timeout?: number; maxNetworkRetries?: number } | undefined;
      const timeout = config?.timeout ?? Infinity;
      const retries = config?.maxNetworkRetries ?? Infinity;
      expect((retries + 1) * timeout).toBeLessThan(60_000);
    });

    it("surfaces a Stripe timeout from createPaymentIntent as a retriable StripeOperationError", async () => {
      mockPaymentIntents.create.mockRejectedValue({ type: "StripeConnectionError" });
      await expect(
        stripeService.createPaymentIntent({ amountCents: 2500, currency: "usd" })
      ).rejects.toMatchObject({ name: "StripeOperationError", isRetriable: true });
    });
  });

  describe("createPaymentIntent", () => {
    it("never starts a charge in a currency Stripe may read ten times too large (#15104)", async () => {
      const charge = { amountCents: 2500, currency: "kwd" };
      await expect(stripeService.createPaymentIntent(charge)).rejects.toThrow(/KWD/);
      await expect(
        stripeService.chargeOffSession({ ...charge, customerId: "cus_1", paymentMethodId: "pm_1" })
      ).rejects.toThrow(/KWD/);
      expect(mockPaymentIntents.create).not.toHaveBeenCalled();
    });

    it("creates a PaymentIntent with manual capture method", async () => {
      const mockIntent = {
        id: "pi_test_123",
        status: "requires_payment_method",
        amount: 5000,
        currency: "usd",
        capture_method: "manual",
        client_secret: "pi_test_123_secret",
      };
      mockPaymentIntents.create.mockResolvedValueOnce(mockIntent);

      const result = await stripeService.createPaymentIntent({
        amountCents: 5000,
        currency: "usd",
        customerId: "cus_test_123",
        reservationId: "res-123",
        metadata: { venueId: "venue-1" },
      });

      expect(mockPaymentIntents.create).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 5000,
          currency: "usd",
          capture_method: "manual",
          automatic_payment_methods: { enabled: true, allow_redirects: "never" },
          customer: "cus_test_123",
          metadata: expect.objectContaining({
            reservationId: "res-123",
            venueId: "venue-1",
          }),
        }),
        undefined
      );
      expect(result.id).toBe("pi_test_123");
      expect(result.clientSecret).toBe("pi_test_123_secret");
    });

    it("forwards an idempotency key as Stripe request options", async () => {
      mockPaymentIntents.create.mockResolvedValueOnce({
        id: "pi_test_789",
        status: "requires_payment_method",
        client_secret: "pi_test_789_secret",
      });

      await stripeService.createPaymentIntent({
        amountCents: 5000,
        currency: "usd",
        reservationId: "res-789",
        idempotencyKey: "res-789:paymentIntent:5000",
      });

      expect(mockPaymentIntents.create).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 5000 }),
        {
          idempotencyKey: "res-789:paymentIntent:5000",
        }
      );
    });

    it("creates PaymentIntent without customer if not provided", async () => {
      const mockIntent = {
        id: "pi_test_456",
        status: "requires_payment_method",
        amount: 2000,
        currency: "usd",
        capture_method: "manual",
        client_secret: "pi_test_456_secret",
      };
      mockPaymentIntents.create.mockResolvedValueOnce(mockIntent);

      const result = await stripeService.createPaymentIntent({
        amountCents: 2000,
        currency: "usd",
        reservationId: "res-456",
      });

      const callArgs = mockPaymentIntents.create.mock.calls[0]?.[0] as
        Record<string, unknown> | undefined;
      if (!callArgs) throw new Error("expected a PaymentIntent create call");
      expect(callArgs.customer).toBeUndefined();
      expect(result.id).toBe("pi_test_456");
    });

    it("creates a PaymentIntent with automatic capture when requested (Big Table event deposits)", async () => {
      mockPaymentIntents.create.mockResolvedValueOnce({
        id: "pi_auto_123",
        status: "requires_payment_method",
        client_secret: "pi_auto_123_secret",
      });

      const result = await stripeService.createPaymentIntent({
        amountCents: 50000,
        currency: "usd",
        reservationId: "res-evt-1",
        captureMethod: "automatic",
        metadata: { eventId: "evt_1" },
        idempotencyKey: "evt_1:paymentIntent:50000",
      });

      expect(mockPaymentIntents.create).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 50000,
          currency: "usd",
          capture_method: "automatic",
          metadata: { reservationId: "res-evt-1", eventId: "evt_1" },
        }),
        { idempotencyKey: "evt_1:paymentIntent:50000" }
      );
      expect(result.id).toBe("pi_auto_123");
    });
  });

  describe("capturePaymentIntent", () => {
    it("captures a payment intent", async () => {
      const mockCaptured = {
        id: "pi_test_123",
        status: "succeeded",
        amount_received: 5000,
      };
      mockPaymentIntents.capture.mockResolvedValueOnce(mockCaptured);

      const result = await stripeService.capturePaymentIntent("pi_test_123");

      expect(mockPaymentIntents.capture).toHaveBeenCalledWith("pi_test_123", undefined, undefined);
      expect(result.status).toBe("succeeded");
    });

    it("forwards an idempotency key as Stripe request options", async () => {
      mockPaymentIntents.capture.mockResolvedValueOnce({ id: "pi_test_123", status: "succeeded" });

      await stripeService.capturePaymentIntent("pi_test_123", "dep-123:apply");

      expect(mockPaymentIntents.capture).toHaveBeenCalledWith("pi_test_123", undefined, {
        idempotencyKey: "dep-123:apply",
      });
    });

    it("captures only part of the hold when given an amount (#14805)", async () => {
      mockPaymentIntents.retrieve.mockResolvedValueOnce({ id: "pi_test_123", currency: "usd" });
      mockPaymentIntents.capture.mockResolvedValueOnce({ id: "pi_test_123", status: "succeeded" });

      await stripeService.capturePaymentIntent("pi_test_123", "dep-123:visitFee:2500", 2500);

      expect(mockPaymentIntents.capture).toHaveBeenCalledWith(
        "pi_test_123",
        { amount_to_capture: 2500 },
        { idempotencyKey: "dep-123:visitFee:2500" }
      );
    });
  });

  describe("cancelPaymentIntent", () => {
    it("cancels a payment intent", async () => {
      const mockCancelled = {
        id: "pi_test_123",
        status: "canceled",
      };
      mockPaymentIntents.cancel.mockResolvedValueOnce(mockCancelled);

      const result = await stripeService.cancelPaymentIntent("pi_test_123");

      expect(mockPaymentIntents.cancel).toHaveBeenCalledWith("pi_test_123", undefined, undefined);
      expect(result.status).toBe("canceled");
    });

    it("forwards an idempotency key as Stripe request options", async () => {
      mockPaymentIntents.cancel.mockResolvedValueOnce({ id: "pi_test_123", status: "canceled" });

      await stripeService.cancelPaymentIntent("pi_test_123", "dep-123:refund");

      expect(mockPaymentIntents.cancel).toHaveBeenCalledWith("pi_test_123", undefined, {
        idempotencyKey: "dep-123:refund",
      });
    });
  });

  describe("retrievePaymentIntent", () => {
    it("retrieves the current state of a PaymentIntent", async () => {
      mockPaymentIntents.retrieve.mockResolvedValueOnce({
        id: "pi_test_123",
        status: "requires_capture",
      });

      const result = await stripeService.retrievePaymentIntent("pi_test_123");

      expect(mockPaymentIntents.retrieve).toHaveBeenCalledWith("pi_test_123");
      expect(result).toEqual({ id: "pi_test_123", status: "requires_capture" });
    });
  });

  describe("getChargeAmounts", () => {
    it("expands latest_charge and returns Stripe's captured and refunded totals", async () => {
      mockPaymentIntents.retrieve.mockResolvedValueOnce({
        id: "pi_test_123",
        latest_charge: { id: "ch_1", currency: "usd", amount_captured: 3000, amount_refunded: 500 },
      });

      const result = await stripeService.getChargeAmounts("pi_test_123");

      expect(mockPaymentIntents.retrieve).toHaveBeenCalledWith("pi_test_123", {
        expand: ["latest_charge"],
      });
      expect(result).toEqual({ capturedCents: 3000, refundedCents: 500 });
    });

    it.each([
      ["a bare charge id", "ch_1"],
      ["no charge", null],
    ])("throws when the intent has %s", async (_label, latest_charge) => {
      mockPaymentIntents.retrieve.mockResolvedValueOnce({ id: "pi_test_123", latest_charge });

      await expect(stripeService.getChargeAmounts("pi_test_123")).rejects.toThrow(/no charge/);
    });
  });

  describe("countFailedDepositRefunds", () => {
    it("counts only OUR failed or canceled refunds of that leg", async () => {
      const tag = { depositId: "dep-1", leg: "closureRefund" };
      mockRefunds.list.mockResolvedValueOnce({
        data: [
          { id: "re_1", status: "failed", metadata: tag },
          { id: "re_2", status: "canceled", metadata: tag },
          { id: "re_3", status: "succeeded", metadata: tag },
          { id: "re_4", status: "failed", metadata: { depositId: "dep-2", leg: "closureRefund" } },
          { id: "re_5", status: "failed", metadata: { depositId: "dep-1", leg: "refundPartial" } },
        ],
      });

      expect(
        await stripeService.countFailedDepositRefunds("pi_test_123", "dep-1", "closureRefund")
      ).toBe(2);
    });
  });

  describe("createPartialRefund", () => {
    it("tags the refund with depositId + leg metadata so a retry can find it specifically (#5722 MED-2)", async () => {
      mockPaymentIntents.retrieve.mockResolvedValueOnce({
        id: "pi_test_123",
        currency: "usd",
        latest_charge: "ch_test_123",
      });
      mockRefunds.create.mockResolvedValueOnce({
        id: "re_1",
        status: "succeeded",
        amount: 3000,
      });

      await stripeService.createPartialRefund("pi_test_123", 3000, "dep-123", "dep-123:refund");

      expect(mockRefunds.create).toHaveBeenCalledWith(
        {
          charge: "ch_test_123",
          amount: 3000,
          metadata: { depositId: "dep-123", leg: "refundPartial" },
        },
        { idempotencyKey: "dep-123:refund" }
      );
    });
  });

  describe("findDepositRefund", () => {
    it("finds OUR tagged refund among several refunds on the same PaymentIntent (#5722 MED-2)", async () => {
      // An unrelated (e.g. dashboard-issued) refund sits alongside ours on
      // the same charge — the lookup must return ours specifically, not an
      // aggregate that would be thrown off by the unrelated one.
      mockRefunds.list.mockResolvedValueOnce({
        data: [
          { id: "re_unrelated", amount: 500, status: "succeeded", metadata: {} },
          {
            id: "re_ours",
            amount: 3000,
            currency: "usd",
            status: "succeeded",
            metadata: { depositId: "dep-123", leg: "refundPartial" },
          },
        ],
      });

      const result = await stripeService.findDepositRefund("pi_test_123", "dep-123");

      expect(mockRefunds.list).toHaveBeenCalledWith({
        payment_intent: "pi_test_123",
        limit: 100,
      });
      expect(result).toEqual({ id: "re_ours", amount: 3000 });
    });

    it("returns null when only an unrelated (larger) refund exists — never mistaken for ours (#5722 MED-2)", async () => {
      // A larger unrelated refund must not read as "our refund already went
      // out" — that would silently skip issuing the guest's actual refund.
      mockRefunds.list.mockResolvedValueOnce({
        data: [{ id: "re_unrelated", amount: 999999, metadata: {} }],
      });

      const result = await stripeService.findDepositRefund("pi_test_123", "dep-123");

      expect(result).toBeNull();
    });

    it("ignores a refund tagged for a different deposit on the same PaymentIntent", async () => {
      mockRefunds.list.mockResolvedValueOnce({
        data: [
          {
            id: "re_other_dep",
            amount: 3000,
            currency: "usd",
            metadata: { depositId: "dep-999", leg: "refundPartial" },
          },
        ],
      });

      const result = await stripeService.findDepositRefund("pi_test_123", "dep-123");

      expect(result).toBeNull();
    });

    it("wraps a Stripe error from the list call", async () => {
      const connectionError = Object.assign(new Error("connection lost"), {
        type: "StripeConnectionError",
      });
      mockRefunds.list.mockRejectedValueOnce(connectionError);

      await expect(stripeService.findDepositRefund("pi_test_123", "dep-123")).rejects.toThrow(
        "connection lost"
      );
    });

    it("ignores a tagged refund whose own status is failed — never counted as sent (#5722 R5 LOW-1)", async () => {
      // Stripe can tag-and-create a refund that itself later fails (e.g. the
      // guest's card no longer accepts refunds) — its metadata still matches
      // ours, but it never actually paid the guest back.
      mockRefunds.list.mockResolvedValueOnce({
        data: [
          {
            id: "re_failed",
            amount: 3000,
            currency: "usd",
            status: "failed",
            metadata: { depositId: "dep-123", leg: "refundPartial" },
          },
        ],
      });

      const result = await stripeService.findDepositRefund("pi_test_123", "dep-123");

      expect(result).toBeNull();
    });

    it("ignores a tagged refund whose own status is canceled", async () => {
      mockRefunds.list.mockResolvedValueOnce({
        data: [
          {
            id: "re_canceled",
            amount: 3000,
            currency: "usd",
            status: "canceled",
            metadata: { depositId: "dep-123", leg: "refundPartial" },
          },
        ],
      });

      const result = await stripeService.findDepositRefund("pi_test_123", "dep-123");

      expect(result).toBeNull();
    });

    it("accepts a tagged refund with status pending as already sent", async () => {
      mockRefunds.list.mockResolvedValueOnce({
        data: [
          {
            id: "re_pending",
            amount: 3000,
            currency: "usd",
            status: "pending",
            metadata: { depositId: "dep-123", leg: "refundPartial" },
          },
        ],
      });

      const result = await stripeService.findDepositRefund("pi_test_123", "dep-123");

      expect(result).toEqual({ id: "re_pending", amount: 3000 });
    });

    it("accepts a tagged refund with status requires_action as already sent (#5744)", async () => {
      // A refund can require additional guest action (e.g. a bank redirect)
      // before it lands — it isn't done, but it also isn't "never sent", so a
      // retry must not treat it as still owing and issue a second refund.
      mockRefunds.list.mockResolvedValueOnce({
        data: [
          {
            id: "re_requires_action",
            amount: 3000,
            currency: "usd",
            status: "requires_action",
            metadata: { depositId: "dep-123", leg: "refundPartial" },
          },
        ],
      });

      const result = await stripeService.findDepositRefund("pi_test_123", "dep-123");

      expect(result).toEqual({ id: "re_requires_action", amount: 3000 });
    });
  });

  describe("createCustomer", () => {
    it("creates a Stripe customer with email and name", async () => {
      const mockCustomer = {
        id: "cus_new_123",
        email: "test@example.com",
        name: "Test User",
      };
      mockCustomers.create.mockResolvedValueOnce(mockCustomer);

      const result = await stripeService.createCustomer({
        email: "test@example.com",
        name: "Test User",
        metadata: { guestId: "guest-1" },
      });

      expect(mockCustomers.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: "test@example.com",
          name: "Test User",
          metadata: expect.objectContaining({ guestId: "guest-1" }),
        }),
        undefined
      );
      expect(result.id).toBe("cus_new_123");
    });

    it("forwards an idempotency key as Stripe request options", async () => {
      mockCustomers.create.mockResolvedValueOnce({
        id: "cus_idem_1",
        email: "guest@example.com",
        name: "Guest",
      });

      await stripeService.createCustomer({
        email: "guest@example.com",
        name: "Guest",
        idempotencyKey: "res-1:customer",
      });

      expect(mockCustomers.create).toHaveBeenCalledWith(
        expect.objectContaining({ email: "guest@example.com" }),
        {
          idempotencyKey: "res-1:customer",
        }
      );
    });
  });

  describe("typed Stripe errors (isRetriable)", () => {
    it("wraps a StripeCardError as non-retriable", async () => {
      const cardError = Object.assign(new Error("Your card was declined."), {
        type: "StripeCardError",
        code: "card_declined",
      });
      mockPaymentIntents.capture.mockRejectedValueOnce(cardError);

      await expect(stripeService.capturePaymentIntent("pi_test_123")).rejects.toMatchObject({
        isRetriable: false,
        stripeType: "StripeCardError",
      });
    });

    it("carries Stripe's error code through", async () => {
      const amountError = Object.assign(
        new Error("Refund amount is greater than unrefunded amount"),
        {
          type: "StripeInvalidRequestError",
          code: "amount_too_large",
        }
      );
      mockPaymentIntents.capture.mockRejectedValueOnce(amountError);

      await expect(stripeService.capturePaymentIntent("pi_test_123")).rejects.toMatchObject({
        stripeType: "StripeInvalidRequestError",
        code: "amount_too_large",
      });
    });

    it("leaves code undefined when Stripe sent none", async () => {
      const noCode = Object.assign(new Error("x"), { type: "StripeInvalidRequestError" });
      mockPaymentIntents.capture.mockRejectedValueOnce(noCode);

      const rejection = await stripeService.capturePaymentIntent("pi_test_123").catch((e) => e);
      expect(rejection.code).toBeUndefined();
    });

    it("wraps a StripeConnectionError as retriable", async () => {
      const connError = Object.assign(new Error("Connection error."), {
        type: "StripeConnectionError",
      });
      mockPaymentIntents.capture.mockRejectedValueOnce(connError);

      await expect(stripeService.capturePaymentIntent("pi_test_123")).rejects.toMatchObject({
        isRetriable: true,
        stripeType: "StripeConnectionError",
      });
    });

    it("wraps a StripeRateLimitError as retriable", async () => {
      const rateLimitError = Object.assign(new Error("Too many requests."), {
        type: "StripeRateLimitError",
      });
      mockPaymentIntents.capture.mockRejectedValueOnce(rateLimitError);

      await expect(stripeService.capturePaymentIntent("pi_test_123")).rejects.toMatchObject({
        isRetriable: true,
        stripeType: "StripeRateLimitError",
      });
    });

    it("wraps an unknown Stripe error as non-retriable", async () => {
      const apiError = Object.assign(new Error("API error."), {
        type: "StripeAPIError",
      });
      mockPaymentIntents.capture.mockRejectedValueOnce(apiError);

      await expect(stripeService.capturePaymentIntent("pi_test_123")).rejects.toMatchObject({
        isRetriable: false,
        stripeType: "StripeAPIError",
      });
    });

    it("re-throws non-Stripe errors unchanged (no isRetriable injected)", async () => {
      // A plain Error has no `.type` property — it must pass through unwrapped.
      const genericError = new Error("Network timeout");
      mockPaymentIntents.capture.mockRejectedValueOnce(genericError);

      const rejection = await stripeService.capturePaymentIntent("pi_test_123").catch((e) => e);
      expect(rejection).toBe(genericError); // same object, not a wrapper
      expect(rejection).not.toHaveProperty("isRetriable");
    });
  });

  describe("SetupIntent & off-session charges (#12870)", () => {
    it("creates an off_session SetupIntent attached to a Stripe customer with stable idempotency key", async () => {
      mockSetupIntents.create.mockResolvedValueOnce({
        id: "seti_test_123",
        status: "requires_payment_method",
        client_secret: "seti_test_123_secret",
        payment_method: null,
      });

      const result = await stripeService.createSetupIntent({
        customerId: "cus_guest_1",
        metadata: { holdId: "hold-1" },
        idempotencyKey: "hold-hold-1:setupIntent",
      });

      expect(mockSetupIntents.create).toHaveBeenCalledWith(
        {
          customer: "cus_guest_1",
          usage: "off_session",
          automatic_payment_methods: { enabled: true, allow_redirects: "never" },
          metadata: { holdId: "hold-1" },
        },
        { idempotencyKey: "hold-hold-1:setupIntent" }
      );
      expect(result).toEqual({
        id: "seti_test_123",
        status: "requires_payment_method",
        clientSecret: "seti_test_123_secret",
        paymentMethodId: null,
      });
    });

    it("cancels an unconfirmed SetupIntent with idempotency key", async () => {
      mockSetupIntents.cancel.mockResolvedValueOnce({
        id: "seti_test_123",
        status: "canceled",
      });

      const result = await stripeService.cancelSetupIntent("seti_test_123", "dep-1:void");

      expect(mockSetupIntents.cancel).toHaveBeenCalledWith("seti_test_123", undefined, {
        idempotencyKey: "dep-1:void",
      });
      expect(result).toEqual({ id: "seti_test_123", status: "canceled" });
    });

    it("charges a saved payment method off-session with confirm: true and deterministic idempotency key", async () => {
      mockPaymentIntents.create.mockResolvedValueOnce({
        id: "pi_offsession_1",
        status: "succeeded",
        client_secret: "pi_offsession_1_secret",
      });

      const result = await stripeService.chargeOffSession({
        amountCents: 1250,
        currency: "usd",
        customerId: "cus_guest_1",
        paymentMethodId: "pm_saved_1",
        reservationId: "res-1",
        metadata: { depositId: "dep-1", action: "refundPartial" },
        idempotencyKey: "dep-1:refundPartial:offsession:1250",
      });

      expect(mockPaymentIntents.create).toHaveBeenCalledWith(
        {
          amount: 1250,
          currency: "usd",
          customer: "cus_guest_1",
          payment_method: "pm_saved_1",
          off_session: true,
          confirm: true,
          automatic_payment_methods: { enabled: true, allow_redirects: "never" },
          metadata: { reservationId: "res-1", depositId: "dep-1", action: "refundPartial" },
        },
        { idempotencyKey: "dep-1:refundPartial:offsession:1250" }
      );
      expect(result).toEqual({
        id: "pi_offsession_1",
        status: "succeeded",
        clientSecret: "pi_offsession_1_secret",
      });
    });

    it("wraps Stripe errors from chargeOffSession with isRetriable metadata", async () => {
      const cardError = Object.assign(new Error("Authentication required"), {
        type: "StripeCardError",
        code: "authentication_required",
      });
      mockPaymentIntents.create.mockRejectedValueOnce(cardError);

      await expect(
        stripeService.chargeOffSession({
          amountCents: 2500,
          currency: "usd",
          customerId: "cus_guest_1",
          paymentMethodId: "pm_saved_1",
        })
      ).rejects.toMatchObject({
        isRetriable: false,
        stripeType: "StripeCardError",
        code: "authentication_required",
      });
    });
  });

  describe("lazy client initialization", () => {
    it("clears the cached client promise on rejection so a subsequent call retries", async () => {
      mockStripeCtor.mockImplementationOnce(() => {
        throw new Error("transient stripe init failure");
      });
      mockPaymentIntents.retrieve.mockResolvedValueOnce({
        id: "pi_retry_1",
        status: "requires_capture",
      });

      await expect(stripeService.retrievePaymentIntent("pi_retry_1")).rejects.toThrow(
        "transient stripe init failure"
      );

      const result = await stripeService.retrievePaymentIntent("pi_retry_1");
      expect(result).toEqual({ id: "pi_retry_1", status: "requires_capture" });
      expect(mockStripeCtor).toHaveBeenCalledTimes(2);
    });
  });

  describe.each(["huf", "isk", "ugx", "cop", "idr", "pkr"])(
    "%s, which Stripe takes in two decimals",
    (currency) => {
      it("sends a new PaymentIntent and an off-session charge at 100x", async () => {
        mockPaymentIntents.create.mockResolvedValue({ id: "pi_1", status: "ok" });

        await stripeService.createPaymentIntent({ amountCents: 20000, currency });
        await stripeService.chargeOffSession({
          amountCents: 20000,
          currency: currency.toUpperCase(),
          customerId: "cus_1",
          paymentMethodId: "pm_1",
        });

        for (const [params] of mockPaymentIntents.create.mock.calls) {
          expect(params).toMatchObject({ amount: 2_000_000 });
        }
      });

      it("scales a partial capture by the intent's currency", async () => {
        mockPaymentIntents.retrieve.mockResolvedValueOnce({ id: "pi_1", currency });
        mockPaymentIntents.capture.mockResolvedValueOnce({ id: "pi_1", status: "succeeded" });

        await stripeService.capturePaymentIntent("pi_1", undefined, 500);

        expect(mockPaymentIntents.capture).toHaveBeenCalledWith(
          "pi_1",
          { amount_to_capture: 50_000 },
          undefined
        );
      });

      it("scales a partial refund out and its result back", async () => {
        mockPaymentIntents.retrieve.mockResolvedValueOnce({ currency, latest_charge: "ch_1" });
        mockRefunds.create.mockResolvedValueOnce({ id: "re_1", amount: 50_000, currency });

        const refund = await stripeService.createPartialRefund("pi_1", 500, "dep_1");

        expect(mockRefunds.create.mock.calls[0]?.[0]).toMatchObject({ amount: 50_000 });
        expect(refund.amount).toBe(500);
      });

      it("reads charge totals and our refund back in app units", async () => {
        mockPaymentIntents.retrieve.mockResolvedValueOnce({
          latest_charge: { amount_captured: 2_000_000, amount_refunded: 50_000, currency },
        });
        mockRefunds.list.mockResolvedValueOnce({
          data: [
            {
              id: "re_1",
              amount: 50_000,
              currency,
              status: "succeeded",
              metadata: { depositId: "dep_1", leg: "refundPartial" },
            },
          ],
        });

        expect(await stripeService.getChargeAmounts("pi_1")).toEqual({
          capturedCents: 20000,
          refundedCents: 500,
        });
        expect(await stripeService.findDepositRefund("pi_1", "dep_1")).toEqual({
          id: "re_1",
          amount: 500,
        });
      });
    }
  );

  // A dashboard refund can be a fraction of a forint, which the app cannot hold (#15079).
  describe("a refund after a fractional one", () => {
    const charge = (currency: string, amount_captured: number, amount_refunded: number) => ({
      currency,
      latest_charge: { id: "ch_1", currency, amount_captured, amount_refunded },
    });
    const refundSent = async (intent: ReturnType<typeof charge>, amountCents: number) => {
      mockPaymentIntents.retrieve.mockResolvedValueOnce(intent);
      mockRefunds.create.mockResolvedValueOnce({ id: "re_1", amount: 1 });
      await stripeService.createPartialRefund("pi_1", amountCents, "dep_1");
      return mockRefunds.create.mock.calls.at(-1)?.[0].amount;
    };

    it.each([
      ["1.40", 140, 9860],
      ["1.60", 160, 9840],
      ["99.90", 9990, 10],
    ])("sends exactly what is left after HUF %s of 100", async (_case, refunded, left) => {
      const intent = charge("huf", 10_000, refunded);
      mockPaymentIntents.retrieve.mockResolvedValueOnce(intent);
      const { capturedCents, refundedCents } = await stripeService.getChargeAmounts("pi_1");

      expect(await refundSent(intent, capturedCents - refundedCents)).toBe(left);
    });

    it("reads a fractional capture that went back in full as nothing left (#15184)", async () => {
      mockPaymentIntents.retrieve.mockResolvedValueOnce(charge("huf", 9960, 9960));
      const { capturedCents, refundedCents } = await stripeService.getChargeAmounts("pi_1");

      expect(refundedCents).toBe(capturedCents);
    });

    it("sends the exact remaining amount when nothing was fractional", async () => {
      expect(await refundSent(charge("huf", 10_000, 100), 99)).toBe(9900);
    });

    // Read as 99, a retry would try to refund a guest who already has everything.
    it("reads our own capped refund back as the amount that was asked for", async () => {
      mockRefunds.list.mockResolvedValueOnce({
        data: [
          {
            id: "re_1",
            amount: 9940,
            currency: "huf",
            status: "succeeded",
            metadata: { depositId: "dep_1", leg: "refundPartial" },
          },
        ],
      });

      expect(await stripeService.findDepositRefund("pi_1", "dep_1")).toMatchObject({ amount: 100 });
    });

    it("reads no charge totals without a currency", async () => {
      mockPaymentIntents.retrieve.mockResolvedValueOnce({
        latest_charge: { id: "ch_1", amount_captured: 100, amount_refunded: 0 },
      });

      await expect(stripeService.getChargeAmounts("pi_1")).rejects.toThrow(/currency/);
    });

    // Stripe must refuse these: more is asked for than rounding explains.
    it.each([
      ["huf", 10_000, 9000, 50, 5000],
      ["usd", 5000, 4000, 1001, 1001],
      ["jpy", 5000, 4000, 1001, 1001],
    ])("does not hide a %s over-refund", async (currency, captured, refunded, asked, sent) => {
      expect(await refundSent(charge(currency, captured, refunded), asked)).toBe(sent);
    });
  });

  it("refuses to guess the scale of an amount with no currency", async () => {
    mockPaymentIntents.retrieve.mockResolvedValueOnce({ latest_charge: "ch_1" });

    await expect(stripeService.createPartialRefund("pi_1", 500, "dep_1")).rejects.toThrow(
      /currency/
    );
    expect(mockRefunds.create).not.toHaveBeenCalled();
  });

  it.each(["usd", "jpy", "krw"])("sends %s amounts unchanged", async (currency) => {
    mockPaymentIntents.create.mockResolvedValueOnce({ id: "pi_1", status: "ok" });

    await stripeService.createPaymentIntent({ amountCents: 20000, currency });

    expect(mockPaymentIntents.create.mock.calls[0]?.[0]).toMatchObject({ amount: 20000 });
  });
});
