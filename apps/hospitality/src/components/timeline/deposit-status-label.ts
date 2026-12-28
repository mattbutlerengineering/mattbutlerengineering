import type { TFunction } from "i18next";

const DEPOSIT_STATUS_KEYS = {
  pending: "timeline.deposit.statuses.pending",
  held: "timeline.deposit.statuses.held",
  applied: "timeline.deposit.statuses.applied",
  refunded: "timeline.deposit.statuses.refunded",
  forfeited: "timeline.deposit.statuses.forfeited",
  partial_refunded: "timeline.deposit.statuses.partialRefunded",
  uncollectable: "timeline.deposit.statuses.uncollectable",
} as const;

export function depositStatusLabel(status: string, t: TFunction): string {
  return status in DEPOSIT_STATUS_KEYS
    ? t(DEPOSIT_STATUS_KEYS[status as keyof typeof DEPOSIT_STATUS_KEYS])
    : status;
}
