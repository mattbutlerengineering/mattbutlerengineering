import { addDays, blockCoversDate, hasHoursOn } from "@mbe/availability";
import type { AvailabilityConfigV2 } from "@mbe/types";

export const WEEK_CHANGES_DAYS = 7;

export type WeekChange =
  | { readonly kind: "closure"; readonly ruleId: string; readonly dates: readonly string[] }
  | { readonly kind: "reopens"; readonly date: string }
  | { readonly kind: "specialHours"; readonly ruleId: string; readonly dates: readonly string[] }
  | { readonly kind: "seasonalStarts"; readonly scheduleId: string; readonly date: string }
  | { readonly kind: "seasonalEnds"; readonly scheduleId: string; readonly date: string };

const isWholeDayVenueClosure = (config: AvailabilityConfigV2, date: string): boolean => {
  const closedByBlock = config.availabilityBlocks.some(
    (b) =>
      !b.deletedAt &&
      b.source !== "tonight" &&
      b.targetKind === "venue" &&
      (b.window == null || (b.window.from === 0 && b.window.to === 2880)) &&
      blockCoversDate(b, date)
  );
  if (closedByBlock) return true;
  return config.dateExceptions.some(
    (ex) =>
      !ex.deletedAt &&
      ex.source !== "tonight" &&
      ex.kind === "closed" &&
      ex.startsOn <= date &&
      (ex.endsOn == null || date <= ex.endsOn)
  );
};

const opensOn = (config: AvailabilityConfigV2, date: string): boolean =>
  !isWholeDayVenueClosure(config, date) && hasHoursOn(config, date);

/** The first date with hours after a closure; days the venue never opens may sit between them. */
function reopensOn(config: AvailabilityConfigV2, date: string): boolean {
  if (!opensOn(config, date)) return false;
  for (let back = 1; back <= WEEK_CHANGES_DAYS; back++) {
    const before = addDays(date, -back);
    if (isWholeDayVenueClosure(config, before)) return true;
    if (hasHoursOn(config, before)) return false;
  }
  return false;
}

/** Computes upcoming V2 changes for the next `days` starting at `from`. */
export function weekChangesV2(
  config: AvailabilityConfigV2,
  from: string,
  days = WEEK_CHANGES_DAYS
): WeekChange[] {
  const windowDates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const last = windowDates.at(-1) ?? from;
  const changes: WeekChange[] = [];

  for (const ex of config.dateExceptions) {
    if (ex.deletedAt != null || ex.source === "tonight") continue;
    if (ex.kind === "use_schedule") {
      if (ex.startsOn >= from && ex.startsOn <= last) {
        changes.push({ kind: "seasonalStarts", scheduleId: ex.scheduleId, date: ex.startsOn });
      }
      if (ex.endsOn && ex.endsOn >= from && ex.endsOn <= last) {
        changes.push({ kind: "seasonalEnds", scheduleId: ex.scheduleId, date: ex.endsOn });
      }
      continue;
    }
    const dates = windowDates.filter(
      (d) => ex.startsOn <= d && (ex.endsOn == null || d <= ex.endsOn)
    );
    if (dates.length === 0) continue;
    changes.push({
      kind: ex.kind === "closed" ? "closure" : "specialHours",
      ruleId: ex.id,
      dates,
    });
  }

  for (const b of config.availabilityBlocks) {
    if (b.deletedAt != null || b.source === "tonight") continue;
    const dates = windowDates.filter((d) => blockCoversDate(b, d));
    if (dates.length === 0) continue;
    changes.push({ kind: "closure", ruleId: b.id, dates });
  }

  for (const d of windowDates) {
    if (reopensOn(config, d)) changes.push({ kind: "reopens", date: d });
  }

  return changes;
}
