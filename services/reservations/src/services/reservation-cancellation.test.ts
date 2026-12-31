import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import type { Reservation } from "@mbe/types";

// Stateful in-memory `prisma.deposit` so the REAL DepositService can run
// against `createInMemoryPayments()` (money-movement assertions below).
const { depositRows } = vi.hoisted(() => ({
  depositRows: new Map<string, Record<string, unknown>>(),
}));

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      deposit: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          const row = depositRows.get(where.id);
          return row ? { ...row } : null;
        }),
        findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => ({
          reservationId: depositRows.get(where.id)?.reservationId ?? "res-123",
        })),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string; status: string };
            data: Record<string, unknown>;
          }) => {
            const row = depositRows.get(where.id);
            if (!row || row.status !== where.status) return { count: 0 };
            depositRows.set(where.id, { ...row, ...data });
            return { count: 1 };
          }
        ),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const row = depositRows.get(where.id);
            if (!row) throw new Error("not found");
            const next = { ...row, ...data };
            depositRows.set(where.id, next);
            return next;
          }
        ),
      },
      reservationEvent: { create: vi.fn() },
      // No event: an ordinary booking.
      reservation: { findUnique: vi.fn(async () => ({ eventId: null })) },
      eventProposal: { findFirst: vi.fn(async () => null) },
    },
  });
});

// Deposit CAS writes run in a venue-scoped transaction; this suite asserts the
// cancellation money flow, not RLS (see rls-route-sweep.integration.test.ts).
vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));

vi.mock("./reservation.js", () => ({
  reservationService: {
    update: vi.fn(),
    getById: vi.fn(),
  },
}));

vi.mock("./reservation-invite.js", () => ({
  revokeInvitesForReservation: vi.fn().mockResolvedValue(1),
}));

vi.mock("./party-came.js", () => ({ partyCame: vi.fn(async () => false) }));

vi.mock("./venue.js", () => ({
  venueService: {
    getById: vi.fn(),
    getPolicyById: vi.fn(),
  },
}));

import { prisma } from "./database.js";
import { reservationService } from "./reservation.js";
import { partyCame } from "./party-came.js";
import { venueService } from "./venue.js";
import { revokeInvitesForReservation } from "./reservation-invite.js";
import type { VenuePolicy } from "./venue.js";
import {
  DepositCaptureAmbiguousError,
  DepositRefundLegIncompleteError,
  DepositWrittenOffUncollectableError,
  DepositConcurrentUpdateError,
  DepositService,
} from "./deposit.js";
import { createInMemoryPayments } from "../transitions/in-memory.js";
import { ReservationTransitionError } from "./reservation-state-machine.js";
import {
  cancelReservationWithDeposit,
  type CancelReservationDeps,
} from "./reservation-cancellation.js";

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "res_1",
    date: "2026-06-15",
    startTime: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    endTime: "2026-06-15T21:00:00Z",
    partySize: 4,
    status: "PENDING",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Jane Doe",
    guestEmail: "jane@example.com",
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "table_1",
    guest: { visitCount: 1, communicationPreference: "email_only" },
    venueId: "venue_1",
    createdAt: "2026-06-01T00:00:00Z",
    updatedAt: "2026-06-01T00:00:00Z",
    ...overrides,
  };
}

/** The injected DepositService fake (the real error classes come from ./deposit.js). */
const depositService = {
  getByReservationId: vi.fn(),
  getById: vi.fn(),
  refund: vi.fn(),
  refundPartial: vi.fn(),
  refundCaptured: vi.fn(),
  forfeit: vi.fn(),
  verifyCaptureCompleted: vi.fn(),
};

function makeDeps() {
  return {
    logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    deposits: depositService as unknown as DepositService,
  } as unknown as CancelReservationDeps;
}

const venuePolicy: VenuePolicy = {
  id: "venue_1",
  slug: "the-oak-table",
  currencyCode: "USD",
  depositEnabled: true,
  depositType: "flat",
  depositAmountCents: null,
  freeCancellationHours: 24,
  lateCancellationFeePercent: 50,
  noShowFeePercent: 100,
};

const heldDeposit = {
  id: "dep_1",
  reservationId: "res_1",
  amountCents: 10000,
  currency: "usd",
  status: "held",
  stripePaymentIntentId: "pi_test_123",
  stripeCustomerId: null,
  heldAt: new Date(),
  appliedAt: null,
  refundedAt: null,
  forfeitedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("cancelReservationWithDeposit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refunds an event deposit by the terms the guest accepted, not the venue's policy today (#15534)", async () => {
    const reservation = makeReservation({
      startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    });
    vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce({ eventId: "evt_1" } as never);
    vi.mocked(prisma.eventProposal.findFirst).mockResolvedValueOnce({
      acceptedTerms: {
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      },
    } as never);
    // The venue has since made the free window one hour: today's policy would refund in full.
    vi.mocked(venueService.getPolicyById).mockResolvedValue({
      ...venuePolicy,
      freeCancellationHours: 1,
    });
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "applied",
      amountCents: 10000,
    } as never);
    depositService.refundCaptured.mockResolvedValueOnce({ refundedCents: 5000 } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(true);
    expect(depositService.refundCaptured).toHaveBeenCalledWith("dep_1", 5000, "cancelRefund");
  });

  it("forfeits the deposit at the no-show boundary (reservation already started)", async () => {
    const reservation = makeReservation({
      startTime: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(venuePolicy);
    vi.mocked(depositService.forfeit).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(true);
    expect(depositService.forfeit).toHaveBeenCalledWith("dep_1", "cancellation");
    expect(depositService.refund).not.toHaveBeenCalled();
    expect(depositService.refundPartial).not.toHaveBeenCalled();
  });

  describe("a guest who cancels after sitting down (#15086)", () => {
    const reservation = makeReservation({
      startTime: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });

    beforeEach(() => {
      vi.mocked(partyCame).mockResolvedValueOnce(true);
      vi.mocked(venueService.getPolicyById).mockResolvedValue(venuePolicy);
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...reservation,
        status: "CANCELLED",
      } as never);
    });

    it("pays no fee: the held deposit is released", async () => {
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);

      const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

      expect(result.success).toBe(true);
      expect(depositService.refund).toHaveBeenCalledWith("dep_1");
      expect(depositService.forfeit).not.toHaveBeenCalled();
    });

    afterEach(() => {
      vi.mocked(partyCame).mockReset().mockResolvedValue(false);
      vi.mocked(depositService.getById).mockReset();
    });

    it.each([
      ["never landed: the hold is let go", "rolled-back-to-held", { refund: 1, refundPartial: 0 }],
      ["landed: the rest still goes back", "succeeded", { refund: 0, refundPartial: 1 }],
    ] as const)("retries a late fee that %s", async (_why, verified, calls) => {
      const halfDone = {
        ...heldDeposit,
        status: "partial_refunded",
        feeAmountCents: 5000,
        refundAmountCents: 5000,
      };
      vi.mocked(partyCame).mockResolvedValue(true);
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(halfDone as never);
      vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce(verified);
      vi.mocked(depositService.getById).mockResolvedValue(heldDeposit as never);

      const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

      expect(result.success).toBe(true);
      expect(depositService.verifyCaptureCompleted).toHaveBeenCalledWith(
        "dep_1",
        "partial_refunded",
        "refundedAt",
        false
      );
      expect(depositService.refund).toHaveBeenCalledTimes(calls.refund);
      expect(depositService.refundPartial).toHaveBeenCalledTimes(calls.refundPartial);
    });

    it("gets no money back by itself from a deposit already paid towards the meal", async () => {
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
        ...heldDeposit,
        status: "applied",
      } as never);
      vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("succeeded");
      vi.mocked(venueService.getPolicyById).mockResolvedValue({
        ...venuePolicy,
        noShowFeePercent: 50,
      });

      const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

      expect(result.success).toBe(true);
      expect(depositService.refundCaptured).not.toHaveBeenCalled();
    });
  });

  it("replays refundPartial from persisted amounts on retry across the no-show boundary", async () => {
    // First attempt captured the card but failed to refund, leaving the
    // deposit `partial_refunded`. A retry now lands after the reservation
    // start time (no-show territory) — the clock-derived action would be
    // `forfeit`, but the retry MUST replay the persisted amounts instead.
    const reservation = makeReservation({
      startTime: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });
    const partialRefundedDeposit = {
      ...heldDeposit,
      status: "partial_refunded",
      feeAmountCents: 5000,
      refundAmountCents: 5000,
    };
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(
      partialRefundedDeposit as never
    );
    vi.mocked(depositService.refundPartial).mockResolvedValueOnce({
      ...partialRefundedDeposit,
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(true);
    expect(depositService.refundPartial).toHaveBeenCalledWith("dep_1", 5000);
    expect(venueService.getPolicyById).not.toHaveBeenCalled();
    expect(depositService.forfeit).not.toHaveBeenCalled();
  });

  it("returns a failure result when a partial_refunded deposit has no persisted amounts", async () => {
    const reservation = makeReservation();
    const partialRefundedNoAmounts = {
      ...heldDeposit,
      status: "partial_refunded",
      feeAmountCents: null,
      refundAmountCents: null,
    };
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(
      partialRefundedNoAmounts as never
    );

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(false);
    expect(depositService.refundPartial).not.toHaveBeenCalled();
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("asks to retry when the deposit's refund is already being sent (#15153)", async () => {
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
      feeAmountCents: 5000,
      refundAmountCents: 5000,
    } as never);
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(
      new DepositConcurrentUpdateError("dep_1", "sendOwedRefund")
    );

    const result = await cancelReservationWithDeposit(makeReservation(), "token123", makeDeps());

    expect(result).toMatchObject({ success: false, status: 409 });
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("proceeds with the cancel when a stuck partial_refunded retry's replay is written off as uncollectable (#5722 R5 LOW-2)", async () => {
    // The authorization was canceled before this row's capture ever landed —
    // nothing was ever charged. The cancel can still proceed with no Stripe
    // op to name for reconciliation.
    const reservation = makeReservation();
    const partialRefundedDeposit = {
      ...heldDeposit,
      status: "partial_refunded",
      feeAmountCents: 5000,
      refundAmountCents: 5000,
    };
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(
      partialRefundedDeposit as never
    );
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(
      new DepositWrittenOffUncollectableError("dep_1")
    );
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(true);
  });

  it("reports a distinct (not the generic) failure detail when a stuck partial_refunded retry's replay is itself unconfirmed (#5722 R4 LOW-1)", async () => {
    // Mirrors reservation-no-show.ts: the card was almost certainly already
    // charged (this row only reaches partial_refunded via a prior successful
    // DB-first transition) — the generic "Could not process the deposit
    // refund" wording would misleadingly suggest nothing happened.
    const reservation = makeReservation();
    const partialRefundedDeposit = {
      ...heldDeposit,
      status: "partial_refunded",
      feeAmountCents: 5000,
      refundAmountCents: 5000,
    };
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(
      partialRefundedDeposit as never
    );
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(
      new DepositCaptureAmbiguousError(
        "dep_1",
        "unknown",
        new Error("payment_intent_unexpected_state")
      )
    );

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.detail).not.toMatch(/could not process the deposit refund/i);
    }
  });

  it("re-verifies a stuck forfeited deposit, never allowing recapture, and proceeds when already succeeded (#5722 R5 MED-1)", async () => {
    // Mirrors reservation-no-show.ts's identical retry guard: a prior
    // attempt's capture reconciliation couldn't confirm the charge with
    // Stripe (DepositCaptureAmbiguousError, #5722 M3) and left the row at
    // `forfeited` without proof. The old code had no branch for this status
    // and would have cancelled straight off the row's own status. A CANCEL
    // is never the SAME operation that produced a forfeited row, so
    // `allowRecapture` must always be `false` here (#5722 R5 MED-1).
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("succeeded");
    vi.mocked(depositService.refundCaptured).mockResolvedValueOnce({ refundedCents: 0 });
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(depositService.verifyCaptureCompleted).toHaveBeenCalledWith(
      "dep_1",
      "forfeited",
      "forfeitedAt",
      false
    );
    expect(result.success).toBe(true);
  });

  it("re-verifies a stuck applied deposit, never allowing recapture, and proceeds when already succeeded (#5722 R5 MED-1)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "applied",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("succeeded");
    vi.mocked(depositService.refundCaptured).mockResolvedValueOnce({ refundedCents: 0 });
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(depositService.verifyCaptureCompleted).toHaveBeenCalledWith(
      "dep_1",
      "applied",
      "appliedAt",
      false
    );
    expect(result.success).toBe(true);
  });

  it("aborts rather than cancelling when a stuck forfeited deposit's capture cannot be verified (#5722 R4 MED-1)", async () => {
    const reservation = makeReservation();
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("failed");

    const result = await cancelReservationWithDeposit(reservation, "token123", deps);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ depositId: "dep_1", reservationId: "res_1" }),
      expect.stringMatching(/ghost charge|verify/i)
    );
  });

  it("returns a harmless 409 (not the 500 failure result) when verifyCaptureCompleted reports concurrent — another retry's rollback already moved the row (#5744 stripe-flow-reviewer REGRESSION fix)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("concurrent");

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("returns a distinct retryable 409 (not the 500 manual-reconciliation result) when verifyCaptureCompleted reports in-flight — the prior capture may still be settling (#5744 stripe-flow-reviewer follow-up)", async () => {
    const reservation = makeReservation();
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("in-flight");

    const result = await cancelReservationWithDeposit(reservation, "token123", deps);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result).toMatchObject({ status: 409, code: "payment-settling" });
      expect(result.detail).toMatch(/settl|retry/i);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
    expect(deps.logger.error).not.toHaveBeenCalled();
  });

  it("staff cancel over a stuck applied deposit rolls back to held and refunds in full — never re-captures (#5722 R5 MED-1)", async () => {
    // Stripe still reports requires_capture (never confirmed captured), so
    // verifyCaptureCompleted rolls the row back to `held` instead of
    // re-capturing (allowRecapture is always false for a cancel). Staff
    // policy then waives the fee and refunds in full — depositService.refund
    // never triggers a Stripe capture, unlike forfeit/refundPartial.
    const reservation = makeReservation();
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "applied",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("rolled-back-to-held");
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "held",
    } as never);
    vi.mocked(depositService.refund).mockResolvedValueOnce({
      ...heldDeposit,
      status: "refunded",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", deps, {
      initiator: "staff",
    });

    expect(depositService.verifyCaptureCompleted).toHaveBeenCalledWith(
      "dep_1",
      "applied",
      "appliedAt",
      false
    );
    expect(depositService.getById).toHaveBeenCalledWith("dep_1");
    expect(result.success).toBe(true);
    expect(depositService.refund).toHaveBeenCalledWith("dep_1");
    expect(depositService.forfeit).not.toHaveBeenCalled();
    expect(depositService.refundPartial).not.toHaveBeenCalled();
    expect(venueService.getPolicyById).not.toHaveBeenCalled();
  });

  it("free-window guest cancel over a stuck forfeited deposit rolls back to held and refunds in full — never re-captures (#5722 R5 MED-1)", async () => {
    // Same Stripe-unconfirmed scenario, but a guest cancel well inside the
    // free-cancellation window (default makeReservation() is 48h out, policy
    // is a 24h free window) — the rolled-back row must be refunded in full
    // via the normal policy evaluation, not re-captured.
    const reservation = makeReservation();
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("rolled-back-to-held");
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "held",
    } as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(venuePolicy);
    vi.mocked(depositService.refund).mockResolvedValueOnce({
      ...heldDeposit,
      status: "refunded",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", deps);

    expect(depositService.verifyCaptureCompleted).toHaveBeenCalledWith(
      "dep_1",
      "forfeited",
      "forfeitedAt",
      false
    );
    expect(result.success).toBe(true);
    expect(depositService.refund).toHaveBeenCalledWith("dep_1");
    expect(depositService.forfeit).not.toHaveBeenCalled();
    expect(depositService.refundPartial).not.toHaveBeenCalled();
  });

  it("returns a 409 (not a failure) when a rolled-back-to-held retry finds the row already moved on by a concurrent request (#5722 R5 MED-1)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "applied",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("rolled-back-to-held");
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "refunded",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result).toMatchObject({ status: 409, code: "booking-busy" });
    }
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("proceeds with the cancel and reports no failure when a stuck forfeited deposit is confirmed uncollectable (#5722 R5 LOW-2)", async () => {
    // Stripe confirms the authorization was canceled before capture — nothing
    // was ever charged, so the cancel can proceed with no Stripe op to name.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("uncollectable");
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(true);
    expect(depositService.refund).not.toHaveBeenCalled();
    expect(depositService.forfeit).not.toHaveBeenCalled();
    expect(depositService.refundPartial).not.toHaveBeenCalled();
  });

  it("aborts the cancel and does not flip status when the deposit refund fails (no ghost state)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(venuePolicy);
    vi.mocked(depositService.refund).mockRejectedValueOnce(new Error("Stripe unavailable"));

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(false);
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("proceeds with cancellation when a late-cancel capture leaves the deposit uncollectable (#13227)", async () => {
    const reservation = makeReservation({
      startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    });
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(venuePolicy);
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(
      new Error("authorization expired")
    );
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "uncollectable",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await cancelReservationWithDeposit(reservation, "token123", deps);

    expect(result.success).toBe(true);
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ reservationId: "res_1", depositId: "dep_1" }),
      expect.stringMatching(/uncollectable/i)
    );
    expect(reservationService.update).toHaveBeenCalledWith(
      "res_1",
      { status: "CANCELLED" },
      undefined
    );
  });

  it("returns Cancellation Incomplete (not generic failure) when late-cancel refundPartial throws DepositRefundLegIncompleteError (#13227)", async () => {
    const reservation = makeReservation({
      startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    });
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(venuePolicy);
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(
      new DepositRefundLegIncompleteError("dep_1", new Error("stripe refund boom"))
    );

    const result = await cancelReservationWithDeposit(reservation, "token123", deps);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
      expect(result.title).toBe("Cancellation Incomplete");
      expect(result.detail).toMatch(/captured.*refund/i);
    }
    expect(deps.logger.error).toHaveBeenCalledTimes(1);
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("returns Cancellation Incomplete with intentStatus logged when late-cancel forfeit throws DepositCaptureAmbiguousError (#13227)", async () => {
    const reservation = makeReservation({
      startTime: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(venuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(
      new DepositCaptureAmbiguousError("dep_1", "processing", new Error("timeout"))
    );

    const result = await cancelReservationWithDeposit(reservation, "token123", deps);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
      expect(result.title).toBe("Cancellation Incomplete");
      expect(result.detail).toMatch(/could not be verified/i);
    }
    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        reservationId: "res_1",
        depositId: "dep_1",
        intentStatus: "processing",
      }),
      expect.stringMatching(/could not be confirmed/i)
    );
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("returns refund-leg-incomplete detail when partial_refunded retry throws DepositRefundLegIncompleteError (#13227)", async () => {
    const reservation = makeReservation();
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
      refundAmountCents: 4000,
    } as never);
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(
      new DepositRefundLegIncompleteError("dep_1", new Error("stripe refund boom"))
    );

    const result = await cancelReservationWithDeposit(reservation, "token123", deps);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
      expect(result.title).toBe("Cancellation Incomplete");
      expect(result.detail).toMatch(/captured.*refund/i);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("returns a harmless 409 (not the 500 failure result) when this invocation loses the deposit-transition race inside resolveHeldDeposit (#5744 LOW-B)", async () => {
    // Two concurrent cancels of the SAME held deposit: the winner's refund
    // already ran, so this invocation's own refund call loses the deposit's
    // own CAS/state-machine guard. It never touched Stripe — this is an
    // ordinary in-progress conflict, not a permanent failure.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(venuePolicy);
    vi.mocked(depositService.refund).mockRejectedValueOnce(
      new DepositConcurrentUpdateError("dep_1", "refund")
    );

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps());

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("returns a 409 failure BEFORE touching the deposit when the reservation cannot transition to CANCELLED (stranded-deposit guard, #2930)", async () => {
    // Reproduces the prod bug: a staff cancel of an already-CANCELLED
    // reservation that (in prod) still has a held deposit. resolveDeposit()
    // must never run — the deposit money-move happens before the transition
    // check would otherwise fire deep inside reservationService.update(),
    // stranding the refund against a 409 response. No getByReservationId
    // mock is queued here: the assertion below proves it's never called, so
    // queuing an unconsumed `mockResolvedValueOnce` would only desync the
    // shared once-queue for later tests.
    const reservation = makeReservation({ status: "CANCELLED" });

    const result = await cancelReservationWithDeposit(reservation, "token123", makeDeps(), {
      initiator: "staff",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(depositService.getByReservationId).not.toHaveBeenCalled();
    expect(depositService.refund).not.toHaveBeenCalled();
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  describe("initiator: staff", () => {
    it("refunds a held deposit in full, waiving any cancellation fee policy", async () => {
      // Reservation is well past the free-cancellation window (would be a
      // partial refund/forfeit under guest policy) — staff cancels must still
      // refund the deposit in full and must never consult the fee policy.
      const reservation = makeReservation({
        startTime: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      });
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
      vi.mocked(depositService.refund).mockResolvedValueOnce({
        ...heldDeposit,
        status: "refunded",
      } as never);
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...reservation,
        status: "CANCELLED",
      } as never);

      const result = await cancelReservationWithDeposit(reservation, "", makeDeps(), {
        initiator: "staff",
      });

      expect(result.success).toBe(true);
      expect(depositService.refund).toHaveBeenCalledWith("dep_1");
      expect(depositService.refundPartial).not.toHaveBeenCalled();
      expect(depositService.forfeit).not.toHaveBeenCalled();
      expect(venueService.getPolicyById).not.toHaveBeenCalled();
    });

    it("aborts the cancel when the staff refund fails (no ghost state)", async () => {
      const reservation = makeReservation();
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
      vi.mocked(depositService.refund).mockRejectedValueOnce(new Error("Stripe unavailable"));

      const result = await cancelReservationWithDeposit(reservation, "", makeDeps(), {
        initiator: "staff",
      });

      expect(result.success).toBe(false);
      expect(reservationService.update).not.toHaveBeenCalled();
    });

    it("persists cancellationReason and cancellationNote when provided", async () => {
      const reservation = makeReservation();
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null as never);
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...reservation,
        status: "CANCELLED",
        cancellationReason: "no_show_policy",
        cancellationNote: "Guest called ahead",
      } as never);

      const result = await cancelReservationWithDeposit(reservation, "", makeDeps(), {
        initiator: "staff",
        cancellationReason: "no_show_policy",
        cancellationNote: "Guest called ahead",
      });

      expect(result.success).toBe(true);
      expect(reservationService.update).toHaveBeenCalledWith(
        "res_1",
        {
          status: "CANCELLED",
          cancellationReason: "no_show_policy",
          cancellationNote: "Guest called ahead",
        },
        undefined
      );
    });

    it("still replays a partial_refunded retry from persisted amounts (retry guard is initiator-agnostic)", async () => {
      const reservation = makeReservation({
        startTime: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      });
      const partialRefundedDeposit = {
        ...heldDeposit,
        status: "partial_refunded",
        feeAmountCents: 5000,
        refundAmountCents: 5000,
      };
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(
        partialRefundedDeposit as never
      );
      vi.mocked(depositService.refundPartial).mockResolvedValueOnce({
        ...partialRefundedDeposit,
      } as never);
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...reservation,
        status: "CANCELLED",
      } as never);

      const result = await cancelReservationWithDeposit(reservation, "", makeDeps(), {
        initiator: "staff",
      });

      expect(result.success).toBe(true);
      expect(depositService.refundPartial).toHaveBeenCalledWith("dep_1", 5000);
      expect(depositService.refund).not.toHaveBeenCalled();
    });
  });

  it("lets exactly one of two racing cancels succeed (CAS dedup, #3109)", async () => {
    // Two concurrent cancels of a no-deposit reservation. Before the CAS,
    // both passed validation against the same status snapshot, both flipped
    // the row, and both notified — two guest emails. Now the status-guarded
    // updateMany matches for exactly one caller; the loser's update() returns
    // null (count 0), so it short-circuits with a 409. Only a success sets off
    // the guest notification (the transitions `cancel` verb), so the loser
    // never notifies — see transitions/index.test.ts.
    const reservation = makeReservation();
    const deps = makeDeps();

    vi.mocked(depositService.getByReservationId).mockResolvedValue(null as never);
    vi.mocked(reservationService.update)
      .mockResolvedValueOnce({ ...reservation, status: "CANCELLED" } as never)
      .mockResolvedValueOnce(null as never);

    const outcomes = await Promise.all([
      cancelReservationWithDeposit(reservation, "token123", deps),
      cancelReservationWithDeposit(reservation, "token123", deps),
    ]);

    expect(outcomes.filter((r) => r.success)).toHaveLength(1);
    const loser = outcomes.find((r) => !r.success);
    expect(loser).toBeDefined();
    if (loser && !loser.success) {
      expect(loser.status).toBe(409);
    }
  });

  it("logs and returns a distinct non-409 result when the final update throws ReservationTransitionError after the deposit is already resolved (ghost-state guard, #3278)", async () => {
    // A concurrent status change lands DURING the Stripe round trip: the
    // deposit forfeiture (money) succeeds, then reservationService.update
    // re-validates the transition against the now-changed row and throws
    // ReservationTransitionError. This is the ghost-state path — money moved,
    // reservation status unchanged — NOT the CAS-count-zero short-circuit
    // (which returns null). It must log at error naming the already-resolved
    // deposit + Stripe op, and MUST NOT read as a harmless 409.
    const reservation = makeReservation({
      startTime: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(venuePolicy);
    vi.mocked(depositService.forfeit).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(reservationService.update).mockRejectedValueOnce(
      new ReservationTransitionError("NO_SHOW", "CANCELLED", [], "reservation")
    );

    const result = await cancelReservationWithDeposit(reservation, "token123", deps);

    // (a) logged at error level, naming the already-resolved deposit + Stripe op.
    expect(deps.logger.error).toHaveBeenCalledTimes(1);
    const [logContext] = vi.mocked(deps.logger.error).mock.calls[0] as [Record<string, unknown>];
    expect(logContext).toMatchObject({
      reservationId: "res_1",
      depositId: "dep_1",
      stripeOp: "forfeit",
    });
    // (b) distinct result, NOT a bare 409 harmless conflict.
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).not.toBe(409);
    }
    // (c) this is the post-resolution transition-error path: the deposit
    // money-move DID run, and no re-notification fires on the failed cancel.
    expect(depositService.forfeit).toHaveBeenCalledWith("dep_1", "cancellation");
  });

  it("returns a harmless 409 (no error log, no 500) when the final update throws ReservationTransitionError but no deposit was resolved (concurrent loser, #3278)", async () => {
    // The double-cancel loser: no held deposit (getByReservationId -> null, so
    // resolved === null — no money moved this call), and the winning request
    // already flipped the row to CANCELLED, so update() re-validates and throws
    // ReservationTransitionError. Because no money moved this is the ordinary
    // harmless conflict, NOT a ghost state: it must return 409 and MUST NOT log
    // an error or emit the manual-reconciliation 500 (which would be a false
    // finance-reconciliation alarm).
    const reservation = makeReservation();
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null as never);
    vi.mocked(reservationService.update).mockRejectedValueOnce(
      new ReservationTransitionError("CANCELLED", "CANCELLED", [], "reservation")
    );

    const result = await cancelReservationWithDeposit(reservation, "token123", deps);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(deps.logger.error).not.toHaveBeenCalled();
    expect(depositService.refund).not.toHaveBeenCalled();
    expect(depositService.forfeit).not.toHaveBeenCalled();
  });

  it("returns a harmless 409 (not the manual-reconciliation 500) when the status write fails after a stuck deposit was confirmed already succeeded — nothing moved THIS call (#5722 R5 LOW-3)", async () => {
    // A prior attempt's own capture already succeeded; this retry's
    // verifyCaptureCompleted just confirms it, moving no money of its own.
    // A subsequent status-write race must surface as the ordinary loser
    // conflict, not a false manual-reconciliation alarm.
    const reservation = makeReservation();
    const deps = makeDeps();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("succeeded");
    vi.mocked(reservationService.update).mockRejectedValueOnce(
      new ReservationTransitionError("CANCELLED", "CANCELLED", [], "reservation")
    );

    const result = await cancelReservationWithDeposit(reservation, "token123", deps);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(deps.logger.error).not.toHaveBeenCalled();
  });

  describe("late cancel where the late fee is 0 (real DepositService + in-memory payments)", () => {
    it.each([
      ["0", 0],
      ["null", null],
    ])(
      "moves no money out of the guest's hold when lateCancellationFeePercent is %s",
      async (_label, feePercent) => {
        const reservation = makeReservation({
          // Inside the 24h free-cancellation window: a late cancel.
          startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
        });
        depositRows.set("dep_1", { ...heldDeposit });
        vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
          ...venuePolicy,
          lateCancellationFeePercent: feePercent,
        });
        vi.mocked(reservationService.update).mockResolvedValueOnce({
          ...reservation,
          status: "CANCELLED",
        } as never);
        const payments = createInMemoryPayments();
        const deps = {
          ...makeDeps(),
          deposits: new DepositService(payments),
        } as unknown as CancelReservationDeps;
        // Real service looks the deposit up by reservation id.
        const realDeposits = deps.deposits;
        vi.spyOn(realDeposits, "getByReservationId").mockResolvedValue({
          ...heldDeposit,
        } as never);

        const result = await cancelReservationWithDeposit(reservation, "token123", deps);

        expect(result.success).toBe(true);
        const ops = payments.calls.map((c) => c.op);
        // No fee is owed, so nothing may be captured (capture-then-refund-all
        // is needless and leaves a charge + refund on the guest's statement)...
        expect(ops).not.toContain("capturePaymentIntent");
        expect(ops).not.toContain("createPartialRefund");
        // ...and the authorization is released instead.
        expect(ops).toContain("cancelPaymentIntent");
        expect(depositRows.get("dep_1")?.status).toBe("refunded");
      }
    );

    it("releases a SetupIntent card-on-file deposit with ZERO charge on free cancellation (#12870)", async () => {
      const setupDeposit = {
        ...heldDeposit,
        stripePaymentIntentId: null,
        stripeSetupIntentId: "seti_adv_1",
        stripePaymentMethodId: "pm_adv_1",
        stripeCustomerId: "cus_adv_1",
      };
      depositRows.set("dep_1", { ...setupDeposit });
      const futureReservation = makeReservation({
        startTime: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
      });
      vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
        ...venuePolicy,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
      });
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...futureReservation,
        status: "CANCELLED",
      } as never);
      const payments = createInMemoryPayments();
      const realDeposits = new DepositService(payments);
      vi.spyOn(realDeposits, "getByReservationId").mockResolvedValue({ ...setupDeposit } as never);
      const deps = { ...makeDeps(), deposits: realDeposits } as unknown as CancelReservationDeps;

      const result = await cancelReservationWithDeposit(futureReservation, "token123", deps);

      expect(result.success).toBe(true);
      expect(payments.calls).toHaveLength(0);
      expect(depositRows.get("dep_1")?.status).toBe("refunded");
    });

    it("charges only the late-cancellation fee off-session on a SetupIntent deposit (#12870)", async () => {
      const setupDeposit = {
        ...heldDeposit,
        amountCents: 5000,
        stripePaymentIntentId: null,
        stripeSetupIntentId: "seti_adv_1",
        stripePaymentMethodId: "pm_adv_1",
        stripeCustomerId: "cus_adv_1",
      };
      depositRows.set("dep_1", { ...setupDeposit });
      // Inside 24h free-cancellation window => 50% late fee ($25.00)
      const soonReservation = makeReservation({
        startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      });
      vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
        ...venuePolicy,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
      });
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...soonReservation,
        status: "CANCELLED",
      } as never);
      const payments = createInMemoryPayments();
      const realDeposits = new DepositService(payments);
      vi.spyOn(realDeposits, "getByReservationId").mockResolvedValue({ ...setupDeposit } as never);
      const deps = { ...makeDeps(), deposits: realDeposits } as unknown as CancelReservationDeps;

      const result = await cancelReservationWithDeposit(soonReservation, "token123", deps);

      expect(result.success).toBe(true);
      expect(payments.calls).toEqual([
        {
          op: "chargeOffSession",
          args: [
            expect.objectContaining({
              amountCents: 2500,
              currency: "usd",
              customerId: "cus_adv_1",
              paymentMethodId: "pm_adv_1",
              idempotencyKey: "dep_1:refundPartial:offsession:2500",
            }),
          ],
        },
      ]);
      expect(depositRows.get("dep_1")?.status).toBe("partial_refunded");
    });
  });

  describe("late cancel where the late fee is 100% (real DepositService + in-memory payments, #13173)", () => {
    it("forfeits a PaymentIntent-held deposit instead of issuing a 0-cent partial refund", async () => {
      const reservation = makeReservation({
        // Inside the 24h free-cancellation window: a late cancel.
        startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      });
      depositRows.set("dep_1", { ...heldDeposit });
      vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
        ...venuePolicy,
        lateCancellationFeePercent: 100,
      });
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...reservation,
        status: "CANCELLED",
      } as never);
      const payments = createInMemoryPayments();
      const realDeposits = new DepositService(payments);
      vi.spyOn(realDeposits, "getByReservationId").mockResolvedValue({ ...heldDeposit } as never);
      const deps = { ...makeDeps(), deposits: realDeposits } as unknown as CancelReservationDeps;

      const result = await cancelReservationWithDeposit(reservation, "token123", deps);

      expect(result.success).toBe(true);
      expect(payments.calls.map((c) => c.op)).toEqual(["capturePaymentIntent"]);
      expect(payments.calls[0]?.args).toEqual(["pi_test_123", "dep_1:forfeit"]);
      expect(depositRows.get("dep_1")?.status).toBe("forfeited");
      expect(depositRows.get("dep_1")?.forfeitOrigin).toBe("cancellation");
    });

    it("forfeits a SetupIntent card-on-file deposit via off-session charge with forfeitOrigin cancellation", async () => {
      const setupDeposit = {
        ...heldDeposit,
        amountCents: 5000,
        stripePaymentIntentId: null,
        stripeSetupIntentId: "seti_adv_1",
        stripePaymentMethodId: "pm_adv_1",
        stripeCustomerId: "cus_adv_1",
      };
      depositRows.set("dep_1", { ...setupDeposit });
      const soonReservation = makeReservation({
        startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      });
      vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
        ...venuePolicy,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 100,
      });
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...soonReservation,
        status: "CANCELLED",
      } as never);
      const payments = createInMemoryPayments();
      const realDeposits = new DepositService(payments);
      vi.spyOn(realDeposits, "getByReservationId").mockResolvedValue({ ...setupDeposit } as never);
      const deps = { ...makeDeps(), deposits: realDeposits } as unknown as CancelReservationDeps;

      const result = await cancelReservationWithDeposit(soonReservation, "token123", deps);

      expect(result.success).toBe(true);
      expect(payments.calls).toEqual([
        {
          op: "chargeOffSession",
          args: [
            expect.objectContaining({
              amountCents: 5000,
              currency: "usd",
              customerId: "cus_adv_1",
              paymentMethodId: "pm_adv_1",
              idempotencyKey: "dep_1:forfeit:offsession",
              metadata: {
                depositId: "dep_1",
                action: "forfeit",
                forfeitOrigin: "cancellation",
              },
            }),
          ],
        },
      ]);
      expect(depositRows.get("dep_1")?.status).toBe("forfeited");
      expect(depositRows.get("dep_1")?.forfeitOrigin).toBe("cancellation");
    });

    it("keeps refundsWholeDeposit winning when amountCents is 0", async () => {
      const zeroDeposit = { ...heldDeposit, amountCents: 0 };
      depositRows.set("dep_1", { ...zeroDeposit });
      const soonReservation = makeReservation({
        startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      });
      vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
        ...venuePolicy,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 100,
      });
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...soonReservation,
        status: "CANCELLED",
      } as never);
      const payments = createInMemoryPayments();
      const realDeposits = new DepositService(payments);
      vi.spyOn(realDeposits, "getByReservationId").mockResolvedValue({ ...zeroDeposit } as never);
      const deps = { ...makeDeps(), deposits: realDeposits } as unknown as CancelReservationDeps;

      const result = await cancelReservationWithDeposit(soonReservation, "token123", deps);

      expect(result.success).toBe(true);
      expect(payments.calls.map((c) => c.op)).toEqual(["cancelPaymentIntent"]);
      expect(depositRows.get("dep_1")?.status).toBe("refunded");
    });
  });

  it("revokes the reservation's party invites once the cancel succeeds, and never fails the cancel if revoke throws", async () => {
    depositService.getByReservationId.mockResolvedValue(null);
    vi.mocked(reservationService.update).mockResolvedValue(
      makeReservation({ status: "CANCELLED" })
    );
    const ok = await cancelReservationWithDeposit(makeReservation(), "tok", makeDeps());
    expect(ok.success).toBe(true);
    expect(revokeInvitesForReservation).toHaveBeenCalledWith({
      venueId: "venue_1",
      reservationId: "res_1",
    });

    vi.mocked(revokeInvitesForReservation).mockRejectedValueOnce(new Error("db down"));
    const again = await cancelReservationWithDeposit(makeReservation(), "tok", makeDeps());
    expect(again.success).toBe(true);
  });

  describe("applied (immediate-capture) event deposits on cancellation (#12878)", () => {
    it("refunds full deposit via refundCaptured when staff cancels an applied deposit", async () => {
      const reservation = makeReservation({ status: "CONFIRMED" });
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
        ...heldDeposit,
        status: "applied",
        appliedAt: new Date(),
        postCaptureRefundCents: null,
      } as never);
      vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("succeeded");
      vi.mocked(depositService.refundCaptured).mockResolvedValueOnce({ refundedCents: 10000 });
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...reservation,
        status: "CANCELLED",
      } as never);

      const result = await cancelReservationWithDeposit(reservation, "tok", makeDeps(), {
        initiator: "staff",
      });

      expect(result.success).toBe(true);
      expect(depositService.refundCaptured).toHaveBeenCalledWith("dep_1", 10000, "cancelRefund");
    });

    it("refunds full deposit via refundCaptured when guest cancels inside freeCancellationHours", async () => {
      const reservation = makeReservation({
        status: "CONFIRMED",
        startTime: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
      });
      vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      } as VenuePolicy);
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
        ...heldDeposit,
        status: "applied",
        appliedAt: new Date(),
        postCaptureRefundCents: 0,
      } as never);
      vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("succeeded");
      vi.mocked(depositService.refundCaptured).mockResolvedValueOnce({ refundedCents: 10000 });
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...reservation,
        status: "CANCELLED",
      } as never);

      const result = await cancelReservationWithDeposit(reservation, "tok", makeDeps(), {
        initiator: "guest",
      });

      expect(result.success).toBe(true);
      expect(depositService.refundCaptured).toHaveBeenCalledWith("dep_1", 10000, "cancelRefund");
    });

    it("is idempotent and skips refundCaptured when postCaptureRefundCents already covers amountCents", async () => {
      const reservation = makeReservation({ status: "CONFIRMED" });
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
        ...heldDeposit,
        status: "applied",
        appliedAt: new Date(),
        postCaptureRefundCents: 10000,
      } as never);
      vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("succeeded");
      vi.mocked(reservationService.update).mockResolvedValueOnce({
        ...reservation,
        status: "CANCELLED",
      } as never);

      const result = await cancelReservationWithDeposit(reservation, "tok", makeDeps(), {
        initiator: "staff",
      });

      expect(result.success).toBe(true);
      expect(depositService.refundCaptured).not.toHaveBeenCalled();
    });
  });

  it("logs divergence and returns 500 when update() returns null after resolving a deposit", async () => {
    const reservation = makeReservation({
      status: "CONFIRMED",
      startTime: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
    });
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    } as VenuePolicy);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(depositService.refund).mockResolvedValueOnce(undefined as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce(null);

    const deps = makeDeps();
    const result = await cancelReservationWithDeposit(reservation, "tok", deps, {
      initiator: "guest",
    });

    expect(result.success).toBe(false);
    if (!result.success) expect(result.status).toBe(500);
    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        reservationId: reservation.id,
        depositId: heldDeposit.id,
        stripeOp: "refund",
      }),
      expect.stringContaining("returned null AFTER the deposit was already resolved")
    );
  });

  it("returns 409 without error log when update() throws ReservationTransitionError after resolving a deposit and re-read shows CANCELLED (#13252)", async () => {
    const reservation = makeReservation({
      status: "CONFIRMED",
      startTime: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
    });
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(venuePolicy);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(depositService.refund).mockResolvedValueOnce(undefined as never);
    vi.mocked(reservationService.update).mockRejectedValueOnce(
      new ReservationTransitionError("CANCELLED", "CANCELLED", [], "reservation")
    );
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const onCancelledBackfill = vi.fn();
    const deps = { ...makeDeps(), onCancelledBackfill };
    const result = await cancelReservationWithDeposit(reservation, "tok", deps, {
      initiator: "guest",
    });

    expect(result.success).toBe(false);
    if (!result.success) expect(result.status).toBe(409);
    expect(deps.logger.error).not.toHaveBeenCalled();
    expect(revokeInvitesForReservation).not.toHaveBeenCalled();
    expect(onCancelledBackfill).not.toHaveBeenCalled();
  });

  it("returns 409 without error log when update() returns null after resolving a deposit and re-read shows CANCELLED (#13252)", async () => {
    const reservation = makeReservation({
      status: "CONFIRMED",
      startTime: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
    });
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(venuePolicy);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(depositService.refund).mockResolvedValueOnce(undefined as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce(null);
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const onCancelledBackfill = vi.fn();
    const deps = { ...makeDeps(), onCancelledBackfill };
    const result = await cancelReservationWithDeposit(reservation, "tok", deps, {
      initiator: "guest",
    });

    expect(result.success).toBe(false);
    if (!result.success) expect(result.status).toBe(409);
    expect(deps.logger.error).not.toHaveBeenCalled();
    expect(revokeInvitesForReservation).not.toHaveBeenCalled();
    expect(onCancelledBackfill).not.toHaveBeenCalled();
  });

  it("triggers slot-alert cancellation backfill best-effort on CANCELLED and never fails cancellation if backfill throws (#12877)", async () => {
    depositService.getByReservationId.mockResolvedValue(null);
    const cancelled = makeReservation({ status: "CANCELLED" });
    vi.mocked(reservationService.update).mockResolvedValue(cancelled);

    const onCancelledBackfill = vi.fn().mockResolvedValue({ matched: true });
    const deps = { ...makeDeps(), onCancelledBackfill };

    const ok = await cancelReservationWithDeposit(makeReservation(), "tok", deps);
    expect(ok.success).toBe(true);
    expect(onCancelledBackfill).toHaveBeenCalledWith(cancelled);

    onCancelledBackfill.mockRejectedValueOnce(new Error("backfill failed"));
    const resilient = await cancelReservationWithDeposit(makeReservation(), "tok", deps);
    expect(resilient.success).toBe(true);
    expect(deps.logger.warn).toHaveBeenCalled();
  });
});
