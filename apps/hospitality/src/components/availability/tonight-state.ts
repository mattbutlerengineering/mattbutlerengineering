import type { TFunction } from "i18next";
import { plannedDayV2 } from "@mbe/availability";
import type { AvailabilityBlock, AvailabilityConfigV2, DateException } from "@mbe/types";
import type { VenueFormat } from "../../hooks/useVenueFormat.js";
import { minuteText } from "./closure-band.js";

/** One Tonight change in force, as a header chip describes it (ux.md F7). */
export type TonightChange =
  | { readonly ruleId: string; readonly kind: "pause_online" }
  | { readonly ruleId: string; readonly kind: "close_early"; readonly closeAt: number }
  | {
      readonly ruleId: string;
      readonly kind: "stop_window";
      readonly from: number;
      readonly to: number;
    }
  | {
      readonly ruleId: string;
      readonly kind: "block_tables";
      readonly tableCount: number;
      readonly from: number;
      readonly to: number;
    }
  | { readonly ruleId: string; readonly kind: "pacing"; readonly covers: number };

const STEP_MINUTES = 30;
/** With no service to read, offer the evening up to 11:30 PM. */
const FALLBACK_LAST_MINUTE = 23 * 60 + STEP_MINUTES;
/** `MinuteSchema` allows a service day up to two days of minutes (ADR-029). */
const MAX_MINUTE = 2880;

/**
 * Half-hour minutes on the service day's scale, from its first opening to its last close, so a
 * 5 PM to 2 AM day offers 5:00 PM through 1:00 AM (next day) and nothing before it opens. Tonight
 * changes are left out so applying one does not shrink the choices.
 */
export function tonightTimeMinutes(
  config: AvailabilityConfigV2,
  timezone: string,
  serviceDate: string
): readonly number[] {
  const { services } = plannedDayV2({ timezone, config }, serviceDate);
  const first = services.length ? Math.min(...services.map((s) => s.opensAt)) : 0;
  const last = services.length
    ? Math.max(...services.map((s) => s.closesAt))
    : FALLBACK_LAST_MINUTE;
  const start = Math.floor(first / STEP_MINUTES) * STEP_MINUTES;
  const end = Math.min(MAX_MINUTE, last);
  return Array.from(
    { length: Math.max(0, Math.floor((end - start) / STEP_MINUTES)) + 1 },
    (_, i) => start + i * STEP_MINUTES
  );
}

const DEFAULT_CLOSE_AT = 22 * 60;
const DEFAULT_STOP_FROM = 19 * 60 + 30;
const DEFAULT_STOP_TO = 20 * 60;

export interface TonightDefaults {
  readonly closeAt: number;
  readonly stopFrom: number;
  readonly stopTo: number;
}

/** The nearest option at or before `target`, else the last option. */
function nearestAtOrBefore(options: readonly number[], target: number): number {
  const before = options.filter((m) => m <= target);
  return before.length ? before[before.length - 1]! : options[options.length - 1]!;
}

/**
 * The control's starting times, kept inside `options` so the selects never show nothing and
 * Apply never sends a time the day does not offer. The stop window is the nearest valid pair
 * (from before to) around the usual 7:30 to 8:00 PM.
 */
export function tonightDefaults(options: readonly number[]): TonightDefaults {
  const closeAt = nearestAtOrBefore(options, DEFAULT_CLOSE_AT);
  const fromChoices = options.slice(0, -1);
  const stopFrom = nearestAtOrBefore(fromChoices.length ? fromChoices : options, DEFAULT_STOP_FROM);
  const after = options.filter((m) => m > stopFrom);
  const stopTo = after.find((m) => m >= DEFAULT_STOP_TO) ?? after[0] ?? stopFrom;
  return { closeAt, stopFrom, stopTo };
}

function describeBlock(block: AvailabilityBlock): TonightChange | null {
  if (block.targetKind === "channel") return { ruleId: block.id, kind: "pause_online" };
  const from = block.window?.from ?? 0;
  const to = block.window?.to ?? MAX_MINUTE;
  if (block.targetKind === "table") {
    return {
      ruleId: block.id,
      kind: "block_tables",
      tableCount: block.tableIds.length,
      from,
      to,
    };
  }
  if (block.targetKind === "venue") {
    return to >= MAX_MINUTE
      ? { ruleId: block.id, kind: "close_early", closeAt: from }
      : { ruleId: block.id, kind: "stop_window", from, to };
  }
  if (block.targetKind === "service" && to >= MAX_MINUTE) {
    return { ruleId: block.id, kind: "close_early", closeAt: from };
  }
  return { ruleId: block.id, kind: "stop_window", from, to };
}

function describeException(ex: DateException): TonightChange | null {
  if (ex.kind === "different_hours" && ex.pacingCap != null) {
    return { ruleId: ex.id, kind: "pacing", covers: ex.pacingCap };
  }
  if (ex.kind === "different_hours" && ex.services?.services.length) {
    const closeAt = Math.max(...ex.services.services.map((s) => s.closesAt));
    return { ruleId: ex.id, kind: "close_early", closeAt };
  }
  return null;
}

/** The Tonight changes for `today` that have not yet reached their service-day boundary. */
export function activeTonightChanges(
  config: Pick<AvailabilityConfigV2, "availabilityBlocks" | "dateExceptions">,
  today: string,
  now: Date
): readonly TonightChange[] {
  const fromBlocks = config.availabilityBlocks.flatMap((block) => {
    if (block.deletedAt != null || block.source !== "tonight" || block.startsOn !== today) {
      return [];
    }
    if (block.expiresAt && new Date(block.expiresAt).getTime() <= now.getTime()) return [];
    const change = describeBlock(block);
    return change ? [change] : [];
  });
  const fromExceptions = config.dateExceptions.flatMap((ex) => {
    if (ex.deletedAt != null || ex.source !== "tonight" || ex.startsOn !== today) return [];
    if (ex.expiresAt && new Date(ex.expiresAt).getTime() <= now.getTime()) return [];
    const change = describeException(ex);
    return change ? [change] : [];
  });
  return [...fromExceptions, ...fromBlocks];
}

/** The chip's words, shared by the Timeline's Tonight control and the Today line on Availability. */
export function tonightChipText(
  change: TonightChange,
  t: TFunction,
  format: Pick<VenueFormat, "formatLocalTime">
): string {
  switch (change.kind) {
    case "pause_online":
      return t("availability.tonight.chip.pause");
    case "close_early":
      return t("availability.tonight.chip.closeEarly", {
        time: minuteText(change.closeAt, t, format),
      });
    case "stop_window":
      return t("availability.tonight.chip.stopWindow", {
        from: minuteText(change.from, t, format),
        to: minuteText(change.to, t, format),
      });
    case "block_tables":
      // The server stores "rest of tonight" as 0 to the two-day maximum.
      if (change.to >= MAX_MINUTE) {
        return change.from === 0
          ? t("availability.tonight.chip.blocked", { count: change.tableCount })
          : t("availability.tonight.chip.blockedFrom", {
              count: change.tableCount,
              from: minuteText(change.from, t, format),
            });
      }
      return t("availability.tonight.chip.blockedWindow", {
        count: change.tableCount,
        from: minuteText(change.from, t, format),
        to: minuteText(change.to, t, format),
      });
    case "pacing":
      return t("availability.tonight.chip.pacing", { count: change.covers });
  }
}
