import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import type { Reservation } from "@mbe/types";

const { depositRows, mockDepositDb } = vi.hoisted(() => {
  const rows = new Map<string, Record<string, unknown>>();
  return {
    depositRows: rows,
    mockDepositDb: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; reservationId?: string } }) => {
        if (where.id) return rows.get(where.id) ?? null;
        if (where.reservationId) {
          for (const row of rows.values()) {
            if (row.reservationId === where.reservationId) return row;
          }
        }
        return null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const row = rows.get(where.id);
        if (!row) throw new Error("not found");
        return row;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: string };
          data: Record<string, unknown>;
        }) => {
          const row = rows.get(where.id);
          if (!row || row.status !== where.status) return { count: 0 };
          rows.set(where.id, { ...row, ...data });
          return { count: 1 };
        }
      ),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const row = rows.get(where.id);
          if (!row) throw new Error("not found");
          const next = { ...row, ...data };
          rows.set(where.id, next);
          return next;
        }
      ),
    },
  };
});

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      deposit: mockDepositDb,
      reservationEvent: { create: vi.fn() },
      tableEvent: { findMany: vi.fn(async () => []) },
      // No event: an ordinary booking (#15567's acceptedTermsForReservation overlay).
      reservation: { findUnique: vi.fn(async () => ({ eventId: null })) },
      eventProposal: { findFirst: vi.fn(async () => null) },
    },
  });
});

vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));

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

import { reservationService } from "./reservation.js";
import { venueService, type VenuePolicy } from "./venue.js";
import { DepositService } from "./deposit.js";
import { recordNoShow } from "./reservation-no-show.js";
import { createInMemoryPayments } from "../transitions/in-memory.js";
import { runWithVenueContext } from "./venue-context-store.js";

function makeReservation(): Reservation {
  return {
    id: "res_setup_1",
    date: "2026-12-30",
    startTime: "2026-12-30T19:00:00.000Z",
    endTime: "2026-12-30T21:00:00.000Z",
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
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
  };
}

const basePolicy: VenuePolicy = {
  id: "venue_1",
  slug: "oak",
  currencyCode: "USD",
  depositEnabled: true,
  depositType: "flat",
  depositAmountCents: 10000,
  freeCancellationHours: 24,
  lateCancellationFeePercent: 50,
  noShowFeePercent: 100,
};

function makeLogger(): FastifyBaseLogger {
  return { error: vi.fn(), info: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger;
}

describe("recordNoShow with SetupIntent card-on-file deposits (#12870)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    depositRows.clear();
    depositRows.set("dep_setup_1", {
      id: "dep_setup_1",
      reservationId: "res_setup_1",
      holdId: null,
      amountCents: 10000,
      currency: "usd",
      status: "held",
      stripePaymentIntentId: null,
      stripeSetupIntentId: "seti_adv_1",
      stripePaymentMethodId: "pm_adv_1",
      stripeCustomerId: "cus_adv_1",
      heldAt: new Date(),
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
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  it("charges the full no-show fee off-session via chargeOffSession and persists the PaymentIntent id", async () => {
    const reservation = makeReservation();
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(basePolicy);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    });

    const payments = createInMemoryPayments();
    const deposits = new DepositService(payments);

    const result = await runWithVenueContext("venue_1", () =>
      recordNoShow(reservation, makeLogger(), deposits)
    );

    expect(result.success).toBe(true);
    expect(payments.calls).toEqual([
      {
        op: "chargeOffSession",
        args: [
          expect.objectContaining({
            amountCents: 10000,
            currency: "usd",
            customerId: "cus_adv_1",
            paymentMethodId: "pm_adv_1",
            idempotencyKey: "dep_setup_1:forfeit:offsession",
          }),
        ],
      },
    ]);
    expect(depositRows.get("dep_setup_1")).toMatchObject({
      status: "forfeited",
      stripePaymentIntentId: "pi_mem_1",
    });
  });

  it("charges only the partial no-show fee off-session when noShowFeePercent < 100", async () => {
    const reservation = makeReservation();
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
      ...basePolicy,
      noShowFeePercent: 40,
    });
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...reservation,
      status: "NO_SHOW",
    });

    const payments = createInMemoryPayments();
    const deposits = new DepositService(payments);

    const result = await runWithVenueContext("venue_1", () =>
      recordNoShow(reservation, makeLogger(), deposits)
    );

    expect(result.success).toBe(true);
    expect(payments.calls).toEqual([
      {
        op: "chargeOffSession",
        args: [
          expect.objectContaining({
            amountCents: 4000,
            currency: "usd",
            customerId: "cus_adv_1",
            paymentMethodId: "pm_adv_1",
            idempotencyKey: "dep_setup_1:refundPartial:offsession:4000",
          }),
        ],
      },
    ]);
    expect(depositRows.get("dep_setup_1")).toMatchObject({
      status: "partial_refunded",
      stripePaymentIntentId: "pi_mem_1",
    });
  });
});
