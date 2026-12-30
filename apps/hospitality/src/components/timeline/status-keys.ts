import type { TFunction } from "i18next";
import type { ReservationStatus } from "@mbe/types";

/**
 * Catalog keys for a reservation's status word. These are the short forms: a badge or a dense
 * grid cell never truncates a status, so each locale picks a word that fits (ux.md § Conventions).
 */
export const RESERVATION_STATUS_KEYS = {
  PENDING: "timeline.status.pending",
  CONFIRMED: "timeline.status.confirmed",
  CANCELLED: "timeline.status.cancelled",
  COMPLETED: "timeline.status.completed",
  NO_SHOW: "timeline.status.noShow",
} as const satisfies Record<ReservationStatus, string>;

/** Catalog keys for a deposit's status word, shared by booking details and the recovery case. */
export const DEPOSIT_STATUS_KEYS = {
  pending: "timeline.deposit.statuses.pending",
  held: "timeline.deposit.statuses.held",
  applied: "timeline.deposit.statuses.applied",
  refunded: "timeline.deposit.statuses.refunded",
  forfeited: "timeline.deposit.statuses.forfeited",
  partial_refunded: "timeline.deposit.statuses.partialRefunded",
  uncollectable: "timeline.deposit.statuses.uncollectable",
  // Not a stored status: the Activity feed's code for a deposit settled by charging the fee (#14805).
  upgrade_fee_charged: "timeline.deposit.statuses.upgradeFeeCharged",
  // Not a stored status either: a refund the guest's bank sent back (#15129).
  refund_failed: "timeline.deposit.statuses.refundFailed",
  refund_settled: "timeline.deposit.statuses.refundSettled",
} as const;

/** Undefined for a status this build does not know (an API ahead of it). */
export function depositStatusWord(status: string, t: TFunction): string | undefined {
  return Object.hasOwn(DEPOSIT_STATUS_KEYS, status)
    ? t(DEPOSIT_STATUS_KEYS[status as keyof typeof DEPOSIT_STATUS_KEYS])
    : undefined;
}
