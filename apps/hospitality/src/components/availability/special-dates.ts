import type { AvailabilityBlock, ClosureSummary, DateException, RefundFailure } from "@mbe/types";

export type SpecialDatesFilter = "all" | "closures" | "special_hours" | "repeating" | "past";

export type SpecialDateRule = AvailabilityBlock | DateException;

export function isBlockRule(rule: SpecialDateRule): rule is AvailabilityBlock {
  return "targetKind" in rule;
}

const isPast = (rule: SpecialDateRule, today: string): boolean =>
  rule.endsOn != null && rule.endsOn < today;

const matches = (rule: SpecialDateRule, past: boolean, filter: SpecialDatesFilter): boolean => {
  if (filter === "past") return past;
  if (past) return false;
  switch (filter) {
    case "all":
      return true;
    case "closures":
      return isBlockRule(rule) ? rule.targetKind !== "channel" : rule.kind === "closed";
    case "special_hours":
      return !isBlockRule(rule) && rule.kind === "different_hours";
    case "repeating":
      return isBlockRule(rule) && (rule.repeatWeekdays?.length ?? 0) > 0;
  }
};

export interface SpecialDateRow {
  readonly rule: SpecialDateRule;
  readonly past: boolean;
}

export function specialDateRows(
  rules: readonly SpecialDateRule[],
  today: string,
  filter: SpecialDatesFilter
): SpecialDateRow[] {
  const rows = rules
    .filter((r) => !r.deletedAt)
    .map((rule) => ({ rule, past: isPast(rule, today) }))
    .filter((row) => matches(row.rule, row.past, filter));
  const byStart = (a: SpecialDateRow, b: SpecialDateRow) =>
    a.rule.startsOn.localeCompare(b.rule.startsOn);
  return [...rows].sort(filter === "past" ? (a, b) => byStart(b, a) : byStart);
}

/** Whether a row stands for more than one date: a range, an open-ended rule, or a repeat. */
export const coversManyDates = (rule: SpecialDateRule): boolean =>
  (isBlockRule(rule) && (rule.repeatWeekdays?.length ?? 0) > 0) || rule.endsOn !== rule.startsOn;

/**
 * "Rivera ($40.00)": a failed refund's guest and amount, in the deposit's own currency.
 */
export function refundFailureLabel(
  failure: RefundFailure,
  formatMoney: (cents: number, currency: string) => string,
  unnamed: string
): string {
  const name = failure.guestName ?? unnamed;
  return failure.amountCents == null || failure.currency == null
    ? name
    : `${name} (${formatMoney(failure.amountCents, failure.currency)})`;
}

export function orphanRefundRules(
  summaries: readonly ClosureSummary[],
  listedRuleIds: readonly string[]
): ClosureSummary[] {
  return summaries.filter(
    (s) => s.refundFailed + s.refundPending > 0 && !listedRuleIds.includes(s.ruleId)
  );
}
