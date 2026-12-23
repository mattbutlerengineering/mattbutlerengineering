/**
 * Shared helpers for linking `ClosureOutcome` rows to V2 `DateException` /
 * `AvailabilityBlock` records (ADR-041).
 */

export type ClosureOwnerKind = "exception" | "block";

/** Matches outcomes linked by V2 `dateExceptionId` / `availabilityBlockId`. */
export function outcomeOwnerWhere(venueId: string, ruleId: string) {
  return {
    venueId,
    OR: [{ dateExceptionId: ruleId }, { availabilityBlockId: ruleId }],
  };
}

/** Canonical identifier of the exception or block that produced an outcome. */
export function outcomeOwnerId(row: {
  dateExceptionId?: string | null;
  availabilityBlockId?: string | null;
}): string {
  return row.dateExceptionId ?? row.availabilityBlockId ?? "";
}

/** Guest-facing message from the owning V2 exception or block. */
export function outcomeGuestMessage(row: {
  dateException?: { guestMessage: string | null } | null;
  availabilityBlock?: { guestMessage: string | null } | null;
}): string | null {
  return row.dateException?.guestMessage ?? row.availabilityBlock?.guestMessage ?? null;
}
