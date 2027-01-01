import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import type { Reservation } from "@mbe/types";

vi.mock("./reservation.js", () => ({
  reservationService: {
    update: vi.fn(),
    getById: vi.fn(),
  },
}));

vi.mock("./venue.js", () => ({
  venueService: {
    getPolicyById: vi.fn(),
  },
}));

vi.mock("./party-came.js", () => ({
  partyCame: vi.fn(),
  PARTY_WAS_SEATED_DETAIL: "seated",
}));

// No event: an ordinary booking. #15567 tests override these per case.
vi.mock("./database.js", () => ({
  prisma: {
    reservation: { findUnique: vi.fn(async () => ({ eventId: null })) },
    eventProposal: { findFirst: vi.fn(async () => null) },
  },
}));

import { prisma } from "./database.js";
import { reservationService } from "./reservation.js";
import { partyCame } from "./party-came.js";
import {
  DepositConcurrentUpdateError,
  DepositRefundLegIncompleteError,
  DepositCaptureAmbiguousError,
  DepositWrittenOffUncollectableError,
  type DepositService,
} from "./deposit.js";
import { StripeOperationError } from "./stripe.js";
import { venueService } from "./venue.js";
import type { VenuePolicy } from "./venue.js";
import { recordNoShow } from "./reservation-no-show.js";
import { ReservationTransitionError } from "./reservation-state-machine.js";

/** The injected DepositService fake (the real error classes come from ./deposit.js). */
const depositService = {
  getByReservationId: vi.fn(),
  getById: vi.fn(),
  forfeit: vi.fn(),
  refundPartial: vi.fn(),
  refund: vi.fn(),
  verifyCaptureCompleted: vi.fn(),
};
const deposits = depositService as unknown as DepositService;

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "res_1",
    date: "2026-06-15",
    startTime: "2026-06-15T19:00:00Z",
    endTime: "2026-06-15T21:00:00Z",
    partySize: 4,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Jane Doe",
    guestEmail: "jane@example.com",
    guestPhone: null,
    guestId: "guest_1",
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

function makeLogger(): FastifyBaseLogger {
  return { error: vi.fn(), info: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger;
}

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

// A 100% no-show fee reproduces the pre-#5719-item-6 behaviour (full
// forfeit) for tests that aren't specifically about the fee split.
const fullNoShowFeeVenuePolicy: VenuePolicy = {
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

describe("recordNoShow", () => {
  beforeEach(() => {
    // #10219: resetAllMocks, not clearAllMocks — a test that returns before
    // consuming its mockResolvedValueOnce queue leaves it for the next test
    // under shuffled order. Every factory above is a bare vi.fn().
    vi.resetAllMocks();
  });

  it("forfeits a held deposit and marks the reservation NO_SHOW (end-to-end)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(true);
    expect(depositService.forfeit).toHaveBeenCalledWith("dep_1", "no_show");
    expect(reservationService.update).toHaveBeenCalledWith(
      "res_1",
      { status: "NO_SHOW" },
      undefined
    );
    if (result.success) {
      expect(result.reservation.status).toBe("NO_SHOW");
    }
  });

  it("records it when staff say that the party never sat down (#15086)", async () => {
    vi.mocked(partyCame).mockResolvedValueOnce(true);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...makeReservation(),
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(makeReservation(), makeLogger(), deposits, undefined, true);

    expect(result.success).toBe(true);
  });

  it("asks first about a party that sat down, and keeps its deposit (#14683)", async () => {
    vi.mocked(partyCame).mockResolvedValueOnce(true);

    const result = await recordNoShow(makeReservation(), makeLogger(), deposits);

    expect(result).toMatchObject({ success: false, status: 409, code: "party-was-seated" });
    expect(depositService.forfeit).not.toHaveBeenCalled();
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("records NO_SHOW with no deposit — counter/risk path still runs, no forfeiture attempted", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(true);
    expect(depositService.forfeit).not.toHaveBeenCalled();
    expect(reservationService.update).toHaveBeenCalledWith(
      "res_1",
      { status: "NO_SHOW" },
      undefined
    );
  });

  it("warns and proceeds without forfeiting when the deposit is still pending (not yet authorized)", async () => {
    // A `pending` deposit has no confirmed Stripe authorization to forfeit —
    // silently skipping it (pre-#5719 behaviour) let staff believe a no-show
    // fee was collected when nothing moved. Surface it instead of hiding it.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      id: "dep_1",
      status: "pending",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);
    const logger = makeLogger();

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(true);
    expect(depositService.forfeit).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ reservationId: "res_1", depositId: "dep_1" }),
      expect.stringMatching(/pending/i)
    );
    if (result.success) {
      expect(result.depositWarning).toMatch(/pending/i);
    }
  });

  it("does not forfeit a deposit that is not held (e.g. already refunded)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "refunded",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(true);
    expect(depositService.forfeit).not.toHaveBeenCalled();
  });

  it("returns a 409 failure BEFORE touching the deposit when the reservation cannot transition to NO_SHOW", async () => {
    const reservation = makeReservation({ status: "CANCELLED" });

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(depositService.getByReservationId).not.toHaveBeenCalled();
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("returns success (not a 500) when a concurrent/retried forfeit loses the CAS but the winner already marked NO_SHOW", async () => {
    // Two concurrent no-show requests both pass the initial transition check
    // and both call forfeit(). The loser's CAS returns count 0 and forfeit()
    // throws DepositConcurrentUpdateError — but the winner already forfeited
    // AND wrote NO_SHOW. Reporting "not marked" here would be a false failure
    // on top of a real success (#5719 item 3).
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(
      new DepositConcurrentUpdateError("dep_1", "forfeit")
    );
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.reservation.status).toBe("NO_SHOW");
    }
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("still returns a 409 conflict (retry) when the CAS loses but the reservation was NOT actually marked NO_SHOW", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(
      new DepositConcurrentUpdateError("dep_1", "forfeit")
    );
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...reservation,
      status: "CONFIRMED",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      // A concurrent-loser is an in-progress conflict, not a failure — the
      // winning request is still working; retrying should succeed once it
      // finishes (#5722 R4 LOW-2).
      expect(result.status).toBe(409);
    }
  });

  it("never reports success from a lost concurrent race even when the winner's optimistic row already matches the target status (#5722 concurrent-loser finding)", async () => {
    // Reproduction from the general re-review: this invocation loses the
    // forfeit CAS, the reservation isn't NO_SHOW yet (the winner hasn't
    // finished), but the winner's DB-first write already left the deposit
    // row at `forfeited`. That row status says nothing about whether the
    // WINNER's own capture (or, for a partial refund, its refund leg) will
    // actually succeed — only the winner's own invocation can know that.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(
      new DepositConcurrentUpdateError("dep_1", "forfeit")
    );
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...reservation,
      status: "CONFIRMED",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
    // The row-status re-read is the winner's business, not this loser's —
    // this invocation must bail out before ever consulting it.
    expect(depositService.getById).not.toHaveBeenCalled();
  });

  it("never treats an ambiguous (unconfirmed) capture status as a resolved no-show, even if the row matches the target status (#5722 M3)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(
      new DepositCaptureAmbiguousError("dep_1", "processing", new Error("stripe boom"))
    );

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    expect(reservationService.update).not.toHaveBeenCalled();
    // Never even consults the row status — an ambiguous capture is decided
    // purely from this invocation's own error, not a status read.
    expect(depositService.getById).not.toHaveBeenCalled();
  });

  it("does not write NO_SHOW when a partial refund's capture succeeds but the refund leg fails (#5722 H1)", async () => {
    const reservation = makeReservation();
    const partialFeePolicy: VenuePolicy = { ...fullNoShowFeeVenuePolicy, noShowFeePercent: 60 };
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(partialFeePolicy);
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(
      new DepositRefundLegIncompleteError("dep_1", new Error("stripe refund boom"))
    );

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
    expect(depositService.getById).not.toHaveBeenCalled();
  });

  it("aborts and does not write NO_SHOW when deposit forfeiture fails (no ghost state)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(new Error("Stripe unavailable"));

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("records the no-show against an already-uncollectable deposit after a permanent capture failure (e.g. expired authorization)", async () => {
    // `deposit.ts` itself verifies the real Stripe state via retrieve and
    // writes the row off as `uncollectable` before rethrowing (#5719 H2) —
    // this layer reads that outcome back from the row's current status
    // rather than re-deriving it from the error's retriable/non-retriable
    // shape. Silently failing the whole no-show made it unrecordable
    // forever; instead proceed with a warning (#5719 item 5).
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(
      new StripeOperationError(new Error("charge expired"), "StripeInvalidRequestError", false)
    );
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "uncollectable",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, logger, deposits);

    expect(depositService.getById).toHaveBeenCalledWith("dep_1");
    expect(reservationService.update).toHaveBeenCalledWith(
      "res_1",
      { status: "NO_SHOW" },
      undefined
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.depositWarning).toMatch(/uncollectable|expired/i);
    }
  });

  it("returns a harmless 409 (not the ghost-state 500) when the status write fails after a write-off — no money moved this call (#5744, mutation-testing gap)", async () => {
    // Written off as uncollectable means NOTHING was charged — this call must
    // NOT be treated as having moved money. A later status-write failure is
    // therefore an ordinary concurrent-no-show conflict, never the
    // manual-reconciliation alarm (which would falsely claim a forfeited
    // deposit now diverges from the reservation's status).
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(
      new StripeOperationError(new Error("charge expired"), "StripeInvalidRequestError", false)
    );
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "uncollectable",
    } as never);
    vi.mocked(reservationService.update).mockRejectedValueOnce(
      new ReservationTransitionError("NO_SHOW", "CANCELLED", [], "reservation")
    );

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(logger.error).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.stringMatching(/manual reconciliation/i)
    );
  });

  it("still fails the no-show when the deposit stays held after a capture failure (Stripe confirms requires_capture)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(new Error("stripe boom"));
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "held",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("never writes off a hold on a non-retriable auth/config error that never reached Stripe's network (#5719 H2)", async () => {
    // A non-retriable StripeAuthenticationError does NOT prove the capture
    // was declined by Stripe — it means the request never got there. Since
    // `deposit.ts` verifies via retrieve and only rolls back to `held` (never
    // writes off) when Stripe confirms `requires_capture`, the row here is
    // still `held` — this must surface as a plain failure, never a false
    // "uncollectable" write-off.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(
      new StripeOperationError(new Error("invalid api key"), "StripeAuthenticationError", false)
    );
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "held",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
    }
  });

  it("treats a capture as resolved when the row already reflects the completed forfeit despite the thrown error", async () => {
    // deposit.ts confirmed via retrieve that the charge actually succeeded
    // (the failure was purely transport-side) and deliberately left the row
    // at `forfeited` rather than rolling back. Reporting a failure here on
    // top of a real success would be a false alarm.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockRejectedValueOnce(new Error("timeout"));
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
      forfeitedAt: new Date(),
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(true);
    expect(reservationService.update).toHaveBeenCalledWith(
      "res_1",
      { status: "NO_SHOW" },
      undefined
    );
  });

  it("never reports a partial no-show as resolved from a generic error left with the row at partial_refunded, even matching targetStatus (#5722, defense in depth)", async () => {
    // By construction this specific mock combination (a bare, untyped error
    // from refundPartial with the row read back as partial_refunded) should
    // no longer arise from the real DepositService — a confirmed-succeeded
    // capture now falls through to the refund leg, and a refund-leg failure
    // is always a distinct DepositRefundLegIncompleteError caught earlier in
    // forfeitHeldDeposit. This test pins the belt-and-braces guard for
    // `partial_refunded`'s row-status fallback anyway: reconcileCaptureLegFailure
    // must never resolve a two-leg refund from row status alone, so an
    // unexpected error here still fails closed instead of guessing
    // (stripe-flow-reviewer, PR #5722, general re-review finding).
    const reservation = makeReservation();
    const partialFeePolicy: VenuePolicy = { ...fullNoShowFeeVenuePolicy, noShowFeePercent: 60 };
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(partialFeePolicy);
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(new Error("stripe refund boom"));
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
      refundAmountCents: 4000,
    } as never);
    const logger = makeLogger();

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalled();
  });

  it("asks to retry when the deposit's refund is already being sent (#15153)", async () => {
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
      feeAmountCents: 6000,
      refundAmountCents: 4000,
    } as never);
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(
      new DepositConcurrentUpdateError("dep_1", "sendOwedRefund")
    );

    const result = await recordNoShow(makeReservation(), makeLogger(), deposits);

    expect(result).toMatchObject({ success: false, status: 409 });
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("captures only the disclosed noShowFeePercent and refunds the remainder (integer cents)", async () => {
    // The guest was disclosed a noShowFeePercent% fee (formatCancellationTerms),
    // but forfeit() captures the FULL deposit — a disclosure/charge mismatch.
    // Mirror the cancel path: capture the fee, refund the rest (#5719 item 6).
    const reservation = makeReservation();
    const partialFeePolicy: VenuePolicy = { ...fullNoShowFeeVenuePolicy, noShowFeePercent: 60 };
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(partialFeePolicy);
    vi.mocked(depositService.refundPartial).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    // 60% of 10000 cents = 6000 fee, 4000 refunded — floored integer cents.
    expect(depositService.refundPartial).toHaveBeenCalledWith("dep_1", 4000);
    expect(depositService.forfeit).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
  });

  it("forfeits an event deposit by the no-show terms the guest accepted, not the venue's policy today (#15567)", async () => {
    // The guest accepted a Big Table proposal disclosing a 60% no-show fee
    // (#15534's acceptedTerms). The venue has since raised its policy to a
    // full 100% no-show fee — staff marking this no-show today must still
    // charge only the 60% the guest actually agreed to.
    const reservation = makeReservation();
    vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce({ eventId: "evt_1" } as never);
    vi.mocked(prisma.eventProposal.findFirst).mockResolvedValueOnce({
      acceptedTerms: {
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 60,
      },
    } as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
      ...fullNoShowFeeVenuePolicy,
      noShowFeePercent: 100,
    });
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(depositService.refundPartial).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    // 60% of 10000 cents = 6000 fee, 4000 refunded — the accepted terms, not
    // today's 100% venue policy, which would have forfeited the whole deposit.
    expect(depositService.refundPartial).toHaveBeenCalledWith("dep_1", 4000);
    expect(depositService.forfeit).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
  });

  it("evaluates the no-show fee tier even when marked slightly before the reservation's exact startTime (#5719 M4)", async () => {
    // Staff clicking "Mark No-Show" a few minutes early (before the reservation's
    // exact startTime clock tick) must still resolve the NO-SHOW fee tier, not
    // fall through to the (usually lower) late-cancellation tier — evaluate at
    // max(now, startTime), never bare `now`.
    const futureStartTime = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const reservation = makeReservation({ startTime: futureStartTime });
    const lateVsNoShowPolicy: VenuePolicy = {
      ...fullNoShowFeeVenuePolicy,
      lateCancellationFeePercent: 10,
      noShowFeePercent: 60,
    };
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(lateVsNoShowPolicy);
    vi.mocked(depositService.refundPartial).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    await recordNoShow(reservation, makeLogger(), deposits);

    // 60% no-show fee on 10000 cents = 6000 fee, 4000 refunded — NOT the 10%
    // late-cancellation fee (9000 cents refunded).
    expect(depositService.refundPartial).toHaveBeenCalledWith("dep_1", 4000);
  });

  it("sets a depositWarning when the no-show resolves to a partial or full refund, so staff know the fee wasn't 100% (#5719 M4)", async () => {
    const reservation = makeReservation();
    const partialFeePolicy: VenuePolicy = { ...fullNoShowFeeVenuePolicy, noShowFeePercent: 60 };
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(partialFeePolicy);
    vi.mocked(depositService.refundPartial).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.depositWarning).toMatch(/refund|60%|partial/i);
    }
  });

  it("cancels (never captures) when the no-show fee policy is 0% — no needless capture-then-refund-in-full round trip (#5719 LOW)", async () => {
    const reservation = makeReservation();
    const zeroFeePolicy: VenuePolicy = { ...fullNoShowFeeVenuePolicy, noShowFeePercent: 0 };
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(zeroFeePolicy);
    vi.mocked(depositService.refund).mockResolvedValueOnce({
      ...heldDeposit,
      status: "refunded",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(depositService.refund).toHaveBeenCalledWith("dep_1");
    expect(depositService.refundPartial).not.toHaveBeenCalled();
    expect(depositService.forfeit).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
  });

  it("returns a 409 conflict when a concurrent request already transitioned the reservation", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    vi.mocked(reservationService.update).mockResolvedValueOnce(null);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result).toMatchObject({ status: 409, code: "booking-changed" });
    }
  });

  it("logs and returns a distinct non-409 result when the status write fails AFTER the deposit was already forfeited (ghost-state guard)", async () => {
    // A concurrent status change lands DURING the Stripe round trip: the
    // deposit forfeit (money) succeeds, then reservationService.update
    // re-validates the transition against the now-changed row and throws
    // ReservationTransitionError. Money moved, reservation status did not —
    // this must be logged for reconciliation and MUST NOT read as a harmless
    // 409 (#5719 item 2).
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(reservationService.update).mockRejectedValueOnce(
      new ReservationTransitionError("NO_SHOW", "CANCELLED", [], "reservation")
    );

    const result = await recordNoShow(reservation, logger, deposits);

    expect(logger.error).toHaveBeenCalledTimes(1);
    const [logContext] = vi.mocked(logger.error).mock.calls[0] as [Record<string, unknown>];
    expect(logContext).toMatchObject({ reservationId: "res_1", depositId: "dep_1" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).not.toBe(409);
    }
  });

  it("re-throws (harmless 409 path) when the status write fails but no deposit was forfeited this call", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    vi.mocked(reservationService.update).mockRejectedValueOnce(
      new ReservationTransitionError("NO_SHOW", "CANCELLED", [], "reservation")
    );
    const logger = makeLogger();

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("logs divergence and returns 500 when update() returns null AFTER the deposit was forfeited and re-read is not NO_SHOW (#13197)", async () => {
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce(null);
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await recordNoShow(reservation, logger, deposits);

    expect(logger.error).toHaveBeenCalledTimes(1);
    const [logContext] = vi.mocked(logger.error).mock.calls[0] as [Record<string, unknown>];
    expect(logContext).toMatchObject({ reservationId: "res_1", depositId: "dep_1" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
    }
  });

  it("returns success without error log when update() returns null AFTER forfeit and re-read shows NO_SHOW (#13197)", async () => {
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce(null);
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.reservation.status).toBe("NO_SHOW");
    }
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("returns 409 without error log or getById when update() returns null and no deposit was forfeited (#13197)", async () => {
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    vi.mocked(reservationService.update).mockResolvedValueOnce(null);

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(logger.error).not.toHaveBeenCalled();
    expect(reservationService.getById).not.toHaveBeenCalled();
  });

  it("replays a stuck partial_refunded deposit's refund on retry instead of silently skipping it (#5719 H1)", async () => {
    // A prior attempt captured the card but failed on the refund leg (or the
    // status write after it) — the deposit is left `partial_refunded`, not
    // `held`, so the old `held`-only branch silently skipped it entirely and
    // marked NO_SHOW without ever completing the guest's refund. Replay from
    // the persisted amount, mirroring resolveDeposit in
    // reservation-cancellation.ts.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
      refundAmountCents: 4000,
    } as never);
    vi.mocked(depositService.refundPartial).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(depositService.refundPartial).toHaveBeenCalledWith("dep_1", 4000);
    expect(venueService.getPolicyById).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
  });

  it("aborts when replaying a stuck partial_refunded deposit's refund fails — never routes a refund-leg failure to uncollectable (#5719 H1)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
      refundAmountCents: 4000,
    } as never);
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(new Error("stripe refund boom"));

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
    }
    expect(depositService.getById).not.toHaveBeenCalled();
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("reports uncollectable and still records the no-show when a stuck partial_refunded retry's replay is written off (#5722 R5 LOW-2)", async () => {
    // The authorization died (canceled) before this row's capture ever
    // landed — nothing was ever charged. The write-off must not block the
    // no-show from being recorded, just report that no fee was collected.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
      refundAmountCents: 4000,
    } as never);
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(
      new DepositWrittenOffUncollectableError("dep_1")
    );
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.depositWarning).toMatch(/uncollectable/i);
    }
  });

  it("reports an ambiguous-capture result (not the generic failure) when a stuck partial_refunded retry's replay is itself unconfirmed (#5722 R4 LOW-1)", async () => {
    // The card was almost certainly already charged (this row only reaches
    // partial_refunded via a prior successful DB-first transition) — the
    // generic DEPOSIT_FAILURE_RESULT message ("could not process the
    // deposit") would misleadingly suggest nothing happened.
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
      refundAmountCents: 4000,
    } as never);
    vi.mocked(depositService.refundPartial).mockRejectedValueOnce(
      new DepositCaptureAmbiguousError(
        "dep_1",
        "unknown",
        new Error("payment_intent_unexpected_state")
      )
    );

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      // Both results are 500-class; the distinction is in the wording —
      // the generic result implies nothing was charged, which would be
      // wrong here.
      expect(result.detail).not.toMatch(/could not process the deposit forfeiture/i);
    }
  });

  it("aborts with a clear log when a partial_refunded deposit is missing its persisted refund amount", async () => {
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "partial_refunded",
      refundAmountCents: null,
    } as never);

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(false);
    expect(depositService.refundPartial).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ depositId: "dep_1", reservationId: "res_1" }),
      expect.stringMatching(/persisted refund amount/i)
    );
  });

  it("returns success (not the ghost-state alarm) when a concurrent request already completed the whole no-show, including the status write (#5719 item 3 remainder)", async () => {
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(reservationService.update).mockRejectedValueOnce(new Error("db conflict"));
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.reservation.status).toBe("NO_SHOW");
    }
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("re-verifies a stuck forfeited deposit and proceeds when the retry re-captures it (#5722 R4 MED-1)", async () => {
    // A prior attempt's capture reconciliation couldn't confirm the charge
    // with Stripe (DepositCaptureAmbiguousError, #5722 M3) and left the row
    // at `forfeited` without proof. The old code had no branch for this
    // status at all and would have marked NO_SHOW without ever checking
    // Stripe — a ghost charge risk if the capture never actually landed.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
      forfeitOrigin: "no_show",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("recaptured");
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    // allowRecapture=true: a no-show retry over its own forfeited row (proven
    // by the persisted forfeitOrigin, #5744 LOW-A) is the ONE case where
    // re-capturing the same forfeit key is safe (#5722 R5 MED-1).
    expect(depositService.verifyCaptureCompleted).toHaveBeenCalledWith(
      "dep_1",
      "forfeited",
      "forfeitedAt",
      true
    );
    expect(result.success).toBe(true);
  });

  it("never allows recapture when the persisted forfeit origin is NOT no_show — a guest late-cancel or staff forfeit must not recapture at full amount (#5744 LOW-A)", async () => {
    // The row reads `forfeited` but a DIFFERENT operation (a guest late-cancel
    // whose own capture was left unconfirmed) produced it. Recapturing here
    // would charge the FULL deposit even though the no-show's own policy
    // might call for less.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
      forfeitOrigin: "cancellation",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("rolled-back-to-held");
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "held",
    } as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    await recordNoShow(reservation, makeLogger(), deposits);

    expect(depositService.verifyCaptureCompleted).toHaveBeenCalledWith(
      "dep_1",
      "forfeited",
      "forfeitedAt",
      false
    );
  });

  it("never allows recapture over a NULL-origin forfeited row — a pre-migration deposit has no known origin and must fail closed (#5744 stripe-flow-reviewer follow-up)", async () => {
    // Rows written before the forfeitOrigin column existed have no origin at
    // all (not "cancellation", not "no_show" — undefined/null). Missing
    // provenance must be treated the same as a wrong one: never assume it's
    // safe to recapture.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
      forfeitOrigin: null,
      upgradeFeeCents: null,
      upgradeFeeChargedCents: null,
      upgradeFeeCheckedAt: null,
      refundOwedCents: null,
      refundSettledCents: null,
      refundRetriedAt: null,
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("rolled-back-to-held");
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "held",
    } as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    await recordNoShow(reservation, makeLogger(), deposits);

    expect(depositService.verifyCaptureCompleted).toHaveBeenCalledWith(
      "dep_1",
      "forfeited",
      "forfeitedAt",
      false
    );
  });

  it("returns a harmless 409 when verifyCaptureCompleted reports concurrent — another retry's rollback already moved the row (#5744 stripe-flow-reviewer REGRESSION fix)", async () => {
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("concurrent");

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("returns a distinct retryable 409 (not the 500 manual-reconciliation result) when verifyCaptureCompleted reports in-flight — the prior capture may still be settling (#5744 stripe-flow-reviewer follow-up)", async () => {
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("in-flight");

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result).toMatchObject({ status: 409, code: "payment-settling" });
      expect(result.detail).toMatch(/settl|retry/i);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("re-verifies a stuck applied deposit, never allowing recapture, and proceeds when already succeeded (#5722 R4 MED-1)", async () => {
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "applied",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("succeeded");
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    // allowRecapture=false: `applied` is only ever set by the separate staff
    // capture route — never the same operation as this no-show (#5722 R5 MED-1).
    expect(depositService.verifyCaptureCompleted).toHaveBeenCalledWith(
      "dep_1",
      "applied",
      "appliedAt",
      false
    );
    expect(result.success).toBe(true);
  });

  it("returns a plain 409 (not the ghost-state alarm) when the status write fails after verifyCaptureCompleted reports a PRIOR capture already succeeded — no money moved this call (#5722 R5 follow-up)", async () => {
    // "succeeded" means a prior attempt already captured the deposit; this
    // invocation never touched Stripe. A subsequent status-write failure is
    // therefore an ordinary concurrent-no-show conflict, not a ghost state —
    // unlike "recaptured", where THIS invocation legitimately charged the
    // card and a later status-write failure must be treated as unreconciled
    // money.
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "applied",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("succeeded");
    vi.mocked(reservationService.update).mockRejectedValueOnce(
      new ReservationTransitionError("NO_SHOW", "CANCELLED", [], "reservation")
    );
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...reservation,
      status: "CANCELLED",
    } as never);

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("rolls an applied deposit back to held and re-runs no-show policy fresh when the retry cannot recapture it (#5722 R5 MED-1)", async () => {
    // The retry can't safely recapture an `applied` row (a different
    // operation set it), so DepositService rolls it back to `held`. The
    // no-show must then re-derive its own action against the now-held row —
    // exactly as if it started there — rather than doing nothing.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "applied",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("rolled-back-to-held");
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "held",
    } as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeeVenuePolicy);
    vi.mocked(depositService.forfeit).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(depositService.forfeit).toHaveBeenCalledWith("dep_1", "no_show");
    expect(result.success).toBe(true);
  });

  it("returns a 409 conflict (not a false success) when a rolled-back-to-held retry finds the row already moved on by a concurrent request (#5744, mutation-testing gap)", async () => {
    // verifyCaptureCompleted confirmed a rollback to `held`, but a concurrent
    // request already won the race to move the row again before this
    // invocation could re-fetch it — the re-fetch must never be trusted as
    // still `held` just because that's what the rollback reported.
    const reservation = makeReservation();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "applied",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("rolled-back-to-held");
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      ...heldDeposit,
      status: "applied",
    } as never);

    const result = await recordNoShow(reservation, makeLogger(), deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(409);
    }
    expect(depositService.forfeit).not.toHaveBeenCalled();
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it("reports uncollectable and still records the no-show when verifyCaptureCompleted confirms the authorization was canceled (#5722 R5 LOW-2)", async () => {
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("uncollectable");
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    } as never);

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.depositWarning).toMatch(/uncollectable/i);
    }
  });

  it("aborts rather than recording a no-show when a stuck forfeited deposit's capture cannot be verified (#5722 R4 MED-1)", async () => {
    const reservation = makeReservation();
    const logger = makeLogger();
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      ...heldDeposit,
      status: "forfeited",
    } as never);
    vi.mocked(depositService.verifyCaptureCompleted).mockResolvedValueOnce("failed");

    const result = await recordNoShow(reservation, logger, deposits);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(500);
    }
    expect(reservationService.update).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ depositId: "dep_1", reservationId: "res_1" }),
      expect.stringMatching(/ghost charge|verify/i)
    );
  });
});
