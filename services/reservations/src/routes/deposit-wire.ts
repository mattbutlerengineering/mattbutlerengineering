import type { Deposit as WireDeposit } from "@mbe/types";
import type { Deposit } from "../generated/prisma/index.js";

const isoOrNull = (date: Date | null): string | null => date?.toISOString() ?? null;

/**
 * The deposit as the wire carries it: the `DepositSchema` allowlist, with the
 * timestamps as ISO strings (what the response serializer made of the row's
 * `Date`s before the schema was typed). `forfeitOrigin` and the fee / refund
 * amounts stay server-side.
 */
export function depositToWire(deposit: Deposit): WireDeposit {
  return {
    id: deposit.id,
    reservationId: deposit.reservationId,
    amountCents: deposit.amountCents,
    currency: deposit.currency,
    status: deposit.status,
    stripePaymentIntentId: deposit.stripePaymentIntentId,
    stripeCustomerId: deposit.stripeCustomerId,
    heldAt: isoOrNull(deposit.heldAt),
    appliedAt: isoOrNull(deposit.appliedAt),
    refundedAt: isoOrNull(deposit.refundedAt),
    forfeitedAt: isoOrNull(deposit.forfeitedAt),
    uncollectableAt: isoOrNull(deposit.uncollectableAt),
    postCaptureRefundCents: deposit.postCaptureRefundCents,
    createdAt: deposit.createdAt.toISOString(),
    updatedAt: deposit.updatedAt.toISOString(),
  };
}
