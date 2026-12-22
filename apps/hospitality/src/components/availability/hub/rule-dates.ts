import { addDays, blockCoversDate } from "@mbe/availability";
import type { AvailabilityBlock, DateException } from "@mbe/types";

const LOOKAHEAD_DAYS = 366;

export function coversOn(rule: AvailabilityBlock | DateException, date: string): boolean {
  if (rule.deletedAt != null) return false;
  if ("targetKind" in rule) return blockCoversDate(rule, date);
  return rule.startsOn <= date && (rule.endsOn == null || date <= rule.endsOn);
}

export function nextDateOn(rule: AvailabilityBlock | DateException, from: string): string | null {
  if (rule.deletedAt != null) return null;
  const start = from > rule.startsOn ? from : rule.startsOn;
  for (let i = 0; i < LOOKAHEAD_DAYS; i += 1) {
    const date = addDays(start, i);
    if (rule.endsOn != null && date > rule.endsOn) return null;
    if (coversOn(rule, date)) return date;
  }
  return null;
}
