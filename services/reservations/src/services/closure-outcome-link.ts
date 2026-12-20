/**
 * Shared helpers for linking `ClosureOutcome` rows to V2 `DateException` /
 * `AvailabilityBlock` records (ADR-041 Stage 4, #12838) while keeping
 * pre-cutover `dateRuleId` rows readable until Stage 7 (#12841) drops it.
 */

export type ClosureOwnerKind = "exception" | "block" | "rule";

/** Matches outcomes linked by V2 `dateExceptionId` / `availabilityBlockId` or legacy `dateRuleId`. */
export function outcomeOwnerWhere(venueId: string, ruleId: string) {
  return {
    venueId,
    OR: [{ dateExceptionId: ruleId }, { availabilityBlockId: ruleId }, { dateRuleId: ruleId }],
  };
}

/** Canonical identifier of the exception, block, or legacy date rule that produced an outcome. */
export function outcomeOwnerId(row: {
  dateExceptionId?: string | null;
  availabilityBlockId?: string | null;
  dateRuleId?: string | null;
}): string {
  return row.dateExceptionId ?? row.availabilityBlockId ?? row.dateRuleId ?? "";
}

/** Guest-facing message from the owning V2 exception/block or legacy date rule. */
export function outcomeGuestMessage(row: {
  dateException?: { guestMessage: string | null } | null;
  availabilityBlock?: { guestMessage: string | null } | null;
  dateRule?: { guestMessage: string | null } | null;
}): string | null {
  return (
    row.dateException?.guestMessage ??
    row.availabilityBlock?.guestMessage ??
    row.dateRule?.guestMessage ??
    null
  );
}
