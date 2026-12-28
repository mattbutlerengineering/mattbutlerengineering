import type { TFunction } from "i18next";
import type { AvailabilityBlock } from "@mbe/types";
import type { VenueFormat } from "../../hooks/useVenueFormat.js";
import { addDays } from "../../utils/service-day.js";

export const DATE_FORMAT = { weekday: "short", month: "short", day: "numeric" } as const;

/** A date in a staff list of rules, which can reach into another year. */
export const ruleDate = (date: string, format: VenueFormat): string =>
  format.formatCalendarDate(date, { ...DATE_FORMAT, year: "numeric" });

/** The dates a rule covers, written out; one with no end reads "From ... on". */
export function ruleDates(
  rule: { readonly startsOn: string; readonly endsOn?: string | null },
  format: VenueFormat,
  t: TFunction
): string {
  const from = ruleDate(rule.startsOn, format);
  if (!rule.endsOn) return t("availabilitySpecial.fromOn", { from });
  if (rule.endsOn === rule.startsOn) return from;
  return t("availabilitySpecial.range", { from, to: ruleDate(rule.endsOn, format) });
}

const SUNDAY = "2026-01-04";

function weekdayList(weekdays: readonly number[], format: VenueFormat): string {
  const days = weekdays.map((d) =>
    format.formatCalendarDate(addDays(SUNDAY, d), { weekday: "long" })
  );
  return new Intl.ListFormat(format.locale, { type: "conjunction" }).format(days);
}

export function closureSubject(rule: AvailabilityBlock, format: VenueFormat, t: TFunction): string {
  const from = format.formatCalendarDate(rule.startsOn, DATE_FORMAT);
  const span =
    rule.endsOn == null
      ? t("availabilitySpecial.reopen.fromOn", { from })
      : rule.endsOn === rule.startsOn
        ? from
        : t("availabilitySpecial.range", {
            from,
            to: format.formatCalendarDate(rule.endsOn, DATE_FORMAT),
          });
  const weekdays = rule.repeatWeekdays ?? [];
  if (weekdays.length > 0) {
    return t("availabilitySpecial.reopen.subjectRepeat", {
      days: weekdayList(weekdays, format),
      span,
    });
  }
  return rule.endsOn == null ? t("availabilitySpecial.reopen.subjectOpen", { from }) : span;
}

export function isOnlinePauseBlock(block: AvailabilityBlock): boolean {
  return (
    !block.deletedAt &&
    block.targetKind === "channel" &&
    block.channels.length === 1 &&
    block.channels[0] === "online" &&
    (block.repeatWeekdays?.length ?? 0) === 0 &&
    (block.source === "pause" || block.endsOn == null)
  );
}

export type ClosureKind =
  | { readonly kind: "venue" }
  | { readonly kind: "section"; readonly section: string }
  | {
      readonly kind: "booking";
      readonly channels: Extract<AvailabilityBlock, { targetKind: "channel" }>["channels"];
    };

export function closureKindOf(
  block: AvailabilityBlock,
  sectionNames?: ReadonlyMap<string, string>
): ClosureKind {
  if (block.targetKind === "channel" && block.channels.length > 0) {
    return { kind: "booking", channels: block.channels };
  }
  const section = block.targetKind === "section" ? sectionNames?.get(block.sectionId) : undefined;
  return section !== undefined ? { kind: "section", section } : { kind: "venue" };
}
