import type { AvailabilityBlock, ClosureTargetKind, DateException } from "@mbe/types";
import { weekdayIndexOf } from "./civil-date.js";

/**
 * The facts behind a "Why this day" layer's `label` and `effect`, as data.
 */

export interface LayerTarget {
  kind: ClosureTargetKind;
  serviceName?: string;
  sectionId?: string;
  bookingTypes?: ("online" | "phone" | "waitlist")[];
}

export interface LayerHoursService {
  name: string;
  opensAt: number;
  closesAt: number;
}

export interface LayerSeries {
  target: LayerTarget;
  weekdays?: number[];
  startsOn: string;
  endsOn?: string;
}

export type LayerTonight =
  { closeAt: number } | { stop: { from: number; to: number } } | { pacingCovers: number };

export interface LayerDetail {
  scheduleName?: string;
  regularWeek?: true;
  hours?: LayerHoursService[];
  target?: LayerTarget;
  window?: { from: number; to: number };
  skippedFrom?: LayerSeries;
  tonight?: LayerTonight;
}

export function hoursOf(
  services: readonly { name: string; opensAt: number; closesAt: number }[]
): LayerHoursService[] {
  return services.map(({ name, opensAt, closesAt }) => ({ name, opensAt, closesAt }));
}

export function targetOfBlock(block: AvailabilityBlock, serviceName?: string): LayerTarget {
  const kind: ClosureTargetKind =
    block.targetKind === "channel"
      ? "booking"
      : block.targetKind === "section" || block.targetKind === "table"
        ? "tables"
        : block.targetKind;
  return {
    kind,
    ...(serviceName !== undefined ? { serviceName } : {}),
    ...(block.targetKind === "section" ? { sectionId: block.sectionId } : {}),
    ...(block.targetKind === "channel" ? { bookingTypes: [...block.channels] } : {}),
  };
}

/** How far past its start an open-ended scope is settled, date by date. */
export const SCOPE_HORIZON_DAYS = 366;

/** Whether a DateException covers `date`. */
export function exceptionCoversDate(exc: DateException, date: string): boolean {
  if (exc.deletedAt != null) return false;
  if (exc.source === "tonight" || exc.expiresAt != null) return exc.startsOn === date;
  return exc.startsOn <= date && (exc.endsOn == null || date <= exc.endsOn);
}

/** Whether a block's stored range and repeat reach `date`. */
export function blockCoversDateSimple(block: AvailabilityBlock, date: string): boolean {
  if (block.deletedAt != null) return false;
  if (block.source === "tonight" || block.expiresAt != null) return block.startsOn === date;
  return (
    block.startsOn <= date &&
    (block.endsOn == null || date <= block.endsOn) &&
    (block.repeatWeekdays.length === 0 || block.repeatWeekdays.includes(weekdayIndexOf(date))) &&
    !block.excludedDates.includes(date)
  );
}
