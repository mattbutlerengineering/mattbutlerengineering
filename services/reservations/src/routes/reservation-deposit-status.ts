import type { FastifyPluginAsync } from "fastify";
import { depositStatusEndpoints, type DepositStatusView } from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { venueScoped } from "./venue-scope.js";
import type { Deposit } from "../generated/prisma/index.js";

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);

/** Builds the member-facing view field by field, so a new column never leaks by default. */
function toDepositStatusView(deposit: Deposit): DepositStatusView {
  return {
    status: deposit.status,
    amountCents: deposit.amountCents,
    currency: deposit.currency,
    heldAt: iso(deposit.heldAt),
    appliedAt: iso(deposit.appliedAt),
    refundedAt: iso(deposit.refundedAt),
    forfeitedAt: iso(deposit.forfeitedAt),
    uncollectableAt: iso(deposit.uncollectableAt),
    postCaptureRefundCents: deposit.postCaptureRefundCents,
    refundOwedCents: deposit.refundOwedCents,
    refundSettledCents: deposit.refundSettledCents,
    refundAmountCents: deposit.refundAmountCents,
    upgradeFeeChargedCents: deposit.upgradeFeeChargedCents,
  };
}

/**
 * Read-only deposit status for any venue member (#9558). The admin
 * `GET /api/v1/deposits` route stays admin-only because it returns Stripe ids
 * and sits beside the money-moving POSTs; this route answers only the fields
 * of `DepositStatusViewSchema`, the response allowlist: Fastify's serializer
 * drops every property the endpoint definition does not name.
 */
export const reservationDepositStatusRoutes: FastifyPluginAsync = async (fastify) => {
  const { depositService } = fastify.services;

  registerEndpoint(fastify, depositStatusEndpoints.get, {
    docs: {
      summary: "Get a reservation's deposit status",
      operationId: "getReservationDepositStatus",
      description:
        "Venue-member read of a reservation's deposit: status, amount, currency and " +
        "lifecycle timestamps only. `data` is null when the reservation has no deposit. " +
        "Never returns Stripe identifiers or payment details.",
      tags: ["Reservations"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    // An unknown id and another venue's id are indistinguishable to a non-admin.
    handler: venueScoped(
      {
        venue: {
          entity: "reservation",
          key: (request) => request.params.id,
          notFound: "Reservation not found",
        },
      },
      async (request) => {
        const deposit = await depositService.getByReservationId(request.params.id);
        return { data: deposit ? toDepositStatusView(deposit) : null };
      }
    ),
  });
};
