import type { TFunction } from "i18next";
import { addDays } from "@mbe/availability";
import type { AvailabilityConfigV2 } from "@mbe/types";
import type { VenueFormat } from "../../hooks/useVenueFormat.js";
import { DATE_FORMAT } from "./rule-subjects.js";
import { closureDetail, hoursRange } from "./special-date-detail.js";
import type { WeekChange } from "./week-changes-v2.js";
import type { WeekChangeRow } from "./week-changes-view.js";

export interface WeekChangeTextContext {
  readonly t: TFunction;
  readonly format: VenueFormat;
  readonly config: AvailabilityConfigV2;
  readonly sectionNames?: ReadonlyMap<string, string>;
}

function datesLabel(dates: readonly string[], { t, format }: WeekChangeTextContext): string {
  const label = (d: string) => format.formatCalendarDate(d, DATE_FORMAT);
  const first = dates[0] ?? "";
  const last = dates.at(-1) ?? first;
  if (dates.length <= 1) return label(first);
  if (dates.every((d, i) => d === addDays(first, i))) {
    return t("availabilitySpecial.range", { from: label(first), to: label(last) });
  }
  return new Intl.ListFormat(format.locale, { type: "conjunction" }).format(dates.map(label));
}

const scheduleName = (config: AvailabilityConfigV2, id: string) =>
  config.weeklySchedules.find((s) => s.id === id)?.name ?? "";

function changeWhat(change: WeekChange, ctx: WeekChangeTextContext): string {
  const { t, format, config } = ctx;
  switch (change.kind) {
    case "closure": {
      const block = config.availabilityBlocks.find((b) => !b.deletedAt && b.id === change.ruleId);
      return block
        ? closureDetail(block, format, t, ctx.sectionNames)
        : t("availabilitySpecial.kind.closure");
    }
    case "reopens":
      return t("availability.weekChanges.reopens");
    case "specialHours": {
      const ex = config.dateExceptions.find((e) => !e.deletedAt && e.id === change.ruleId);
      const range = ex ? hoursRange(ex, format, t) : null;
      return [t("availabilitySpecial.kind.specialHours"), range].filter(Boolean).join(" · ");
    }
    case "seasonalStarts":
      return t("availability.weekChanges.seasonalStarts", {
        name: scheduleName(config, change.scheduleId),
      });
    case "seasonalEnds":
      return t("availability.weekChanges.seasonalEnds", {
        name: scheduleName(config, change.scheduleId),
      });
  }
}

export function weekChangeRowText(row: WeekChangeRow, ctx: WeekChangeTextContext): string {
  if ("holiday" in row) {
    const name = ctx.t(`availabilitySpecial.holidays.name.${row.holiday.id}`);
    return `${datesLabel([row.date], ctx)} · ${ctx.t("availability.weekChanges.holiday", { name })}`;
  }
  const dates = "dates" in row.change ? row.change.dates : [row.change.date];
  return `${datesLabel(dates, ctx)} · ${changeWhat(row.change, ctx)}`;
}
