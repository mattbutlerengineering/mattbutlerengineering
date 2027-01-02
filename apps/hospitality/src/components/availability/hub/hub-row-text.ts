import { addDays, MINUTES_PER_DAY } from "@mbe/availability";
import { bookingRulesText } from "../booking-rules.js";
import { scheduleNameText } from "../day-summary.js";
import type { LineHours, RegularWeekLineService } from "../regular-week-line.js";
import type { ScheduleUsage } from "./hub-rows.js";
import { closuresLines } from "./hub-closures-text.js";
import type {
  BookingRulesRow,
  HubRowModels,
  RegularHoursRow,
  SeasonalHoursRow,
} from "./hub-rows.js";
import type { SpecialDatesRow } from "./hub-special-dates.js";
import { shortDate, type HubTextContext } from "./hub-text.js";
import { weekHoursRows, type WeekHoursService } from "./hub-week-table.js";

/**
 * The hub's five rows in words (availability-hub ux.md, "Hub"): `hubRows` gives the facts, this
 * gives each row its title and its lines. Pure: no React. A row with nothing to list has one line,
 * its empty sentence. Row 4 is worded in `hub-closures-text.ts`. Rows 1–3 with hours or dates
 * also carry a `detail` table so the overview can be scanned as rows (#15737).
 */

export interface HubLine {
  readonly text: string;
  /** Row 1 only: the service this line is about, so a Manager's line can open it. */
  readonly venueServiceId?: string;
  /** Row 4 only: the rule this line reads, which tells apart two lines that read the same. */
  readonly ruleId?: string;
}

export interface HubWeekServiceHours {
  readonly venueServiceId: string;
  readonly name: string;
  /** Open–close, locale clock. */
  readonly hours: string;
  /** Last seating, or `null` when it is the close. */
  readonly lastSeating: string | null;
}

export interface HubWeekTableRow {
  readonly day: string;
  readonly closed: boolean;
  readonly services: readonly HubWeekServiceHours[];
}

export interface HubWeekTable {
  /** Date-range label for a later period; `null` on the week in force. */
  readonly caption: string | null;
  readonly rows: readonly HubWeekTableRow[];
}

export interface HubSeasonalTableRow {
  readonly dates: string;
  readonly schedule: string;
  readonly active: boolean;
}

export interface HubExceptionTableRow {
  readonly date: string;
  readonly what: string;
}

export type HubRowDetail =
  | { readonly kind: "week"; readonly tables: readonly HubWeekTable[] }
  | {
      readonly kind: "seasonal";
      readonly rows: readonly HubSeasonalTableRow[];
      readonly more: number;
    }
  | {
      readonly kind: "exceptions";
      readonly rows: readonly HubExceptionTableRow[];
      readonly holidays: string | null;
    };

export interface HubRowText {
  readonly row: 1 | 2 | 3 | 4 | 5;
  readonly title: string;
  /** Empty when `detail` is the row's body. */
  readonly lines: readonly HubLine[];
  /** Rows 1–3 when there is something to tabulate; otherwise `null`. */
  readonly detail: HubRowDetail | null;
}

const line = (text: string): HubLine => ({ text });

/** A known Sunday, so a weekday index plus this date names that weekday in any locale. */
const SUNDAY = "2026-10-25";

/** Monday-first consecutive days as "Mon", "Wed–Fri" or "Mon–Sun". */
function dayLabel(weekdays: readonly number[], { format }: HubTextContext): string {
  const name = (day: number) =>
    format.formatCalendarDate(addDays(SUNDAY, day), { weekday: "short" });
  const first = weekdays[0];
  const last = weekdays[weekdays.length - 1];
  if (first === undefined || last === undefined) return "";
  return first === last ? name(first) : `${name(first)}–${name(last)}`;
}

/**
 * Compact locale clock for the hub tables: "10:45a" in a 12-hour locale, "10:45" in a 24-hour
 * one. Past midnight on the service day keeps the calendar's "(next day)" wording.
 */
function compactMinuteText(minute: number, ctx: HubTextContext): string {
  const wrapped = minute % MINUTES_PER_DAY;
  const date = new Date(Date.UTC(1970, 0, 1, Math.floor(wrapped / 60), wrapped % 60));
  const parts = new Intl.DateTimeFormat(ctx.format.locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === "hour")?.value ?? "";
  const mins = parts.find((part) => part.type === "minute")?.value ?? "";
  const dayPeriod = parts.find((part) => part.type === "dayPeriod")?.value;
  const clock = dayPeriod
    ? `${hour}:${mins}${dayPeriod.toLowerCase().startsWith("p") ? "p" : "a"}`
    : `${hour}:${mins}`;
  return minute >= MINUTES_PER_DAY
    ? ctx.t("availability.calendar.nextDay", { time: clock })
    : clock;
}

function hoursRange(times: LineHours, ctx: HubTextContext): string {
  return ctx.t("availability.serviceHours.range", {
    open: compactMinuteText(times.opensAt, ctx),
    close: compactMinuteText(times.closesAt, ctx),
  });
}

function lastSeatingText(times: LineHours, ctx: HubTextContext): string | null {
  if (times.lastSeatingAt === times.closesAt) return null;
  return ctx.t("availabilityHub.hub.regular.lastSeating", {
    time: compactMinuteText(times.lastSeatingAt, ctx),
  });
}

function weekServiceHours(service: WeekHoursService, ctx: HubTextContext): HubWeekServiceHours {
  return {
    venueServiceId: service.venueServiceId,
    name: service.name,
    hours: hoursRange(service, ctx),
    lastSeating: lastSeatingText(service, ctx),
  };
}

function weekTable(
  services: readonly RegularWeekLineService[],
  caption: string | null,
  ctx: HubTextContext
): HubWeekTable {
  return {
    caption,
    rows: weekHoursRows(services).map((row) => ({
      day: dayLabel(row.weekdays, ctx),
      closed: row.services.length === 0,
      services: row.services.map((service) => weekServiceHours(service, ctx)),
    })),
  };
}

function sameWeek(
  a: readonly RegularWeekLineService[],
  b: readonly RegularWeekLineService[]
): boolean {
  return JSON.stringify(weekHoursRows(a)) === JSON.stringify(weekHoursRows(b));
}

function regularHoursDetail(
  row: RegularHoursRow,
  ctx: HubTextContext
): { lines: HubLine[]; detail: HubRowDetail | null } {
  const { t } = ctx;
  if (row.services.length === 0) {
    return { lines: [line(t("availabilityHub.hub.regular.empty"))], detail: null };
  }
  const tables = [weekTable(row.services, null, ctx)];
  const { upcoming } = row;
  // A change saved for a later date reads here before it takes over, unless it reads the same.
  if (upcoming && !sameWeek(upcoming.services, row.services)) {
    const caption = upcoming.endsOn
      ? t("availabilityHub.hub.regular.periodCaption", {
          from: shortDate(upcoming.startsOn, ctx),
          to: shortDate(upcoming.endsOn, ctx),
        })
      : t("availabilityHub.hub.regular.fromCaption", {
          date: shortDate(upcoming.startsOn, ctx),
        });
    tables.push(weekTable(upcoming.services, caption, ctx));
  }
  return { lines: [], detail: { kind: "week", tables } };
}

function periodDates(startsOn: string | null, endsOn: string | null, ctx: HubTextContext): string {
  const { t } = ctx;
  const from = startsOn && shortDate(startsOn, ctx);
  const to = endsOn && shortDate(endsOn, ctx);
  if (from && to && from === to) return from;
  if (from && to) return t("availabilityHub.hub.seasonal.datesRange", { from, to });
  if (from) return t("availabilityHub.hub.seasonal.datesFrom", { from });
  if (to) return t("availabilityHub.hub.seasonal.datesUntil", { to });
  return t("availabilityHub.hub.seasonal.datesOpen");
}

function periodActive(startsOn: string | null, endsOn: string | null, today: string): boolean {
  if (startsOn && startsOn > today) return false;
  if (endsOn && endsOn < today) return false;
  return startsOn !== null || endsOn !== null;
}

function usageRows(
  name: string,
  usage: ScheduleUsage,
  today: string,
  ctx: HubTextContext
): { item: HubSeasonalTableRow; startsOn: string }[] {
  const { t } = ctx;
  if (usage.kind === "unused") {
    return [
      {
        item: { dates: t("availabilityHub.hub.seasonal.unused"), schedule: name, active: false },
        startsOn: "9999",
      },
    ];
  }
  if (usage.kind === "rules") {
    return [
      {
        item: {
          dates: t("availabilityHub.hub.seasonal.byDates", { count: usage.count }),
          schedule: name,
          active: false,
        },
        startsOn: "9999",
      },
    ];
  }
  return usage.periods.map((period) => ({
    item: {
      dates: periodDates(period.startsOn, period.endsOn, ctx),
      schedule: name,
      active: periodActive(period.startsOn, period.endsOn, today),
    },
    startsOn: period.startsOn ?? "0000",
  }));
}

function seasonalHoursDetail(
  row: SeasonalHoursRow,
  today: string,
  ctx: HubTextContext
): { lines: HubLine[]; detail: HubRowDetail | null } {
  const { t } = ctx;
  if (row.sets.length === 0) {
    return { lines: [line(t("availabilityHub.hub.seasonal.empty"))], detail: null };
  }
  const dated = row.sets.flatMap((set) =>
    usageRows(scheduleNameText(set.name, t), set.usage, today, ctx)
  );
  dated.sort(
    (a, b) => a.startsOn.localeCompare(b.startsOn) || a.item.schedule.localeCompare(b.item.schedule)
  );
  return {
    lines: [],
    detail: { kind: "seasonal", rows: dated.map((entry) => entry.item), more: row.more },
  };
}

function specialDatesDetail(
  row: SpecialDatesRow,
  ctx: HubTextContext
): { lines: HubLine[]; detail: HubRowDetail | null } {
  const { t } = ctx;
  const holidays =
    row.holidaysNotPlanned > 0
      ? t("availabilityHub.hub.special.holidays", { count: row.holidaysNotPlanned })
      : null;
  if (row.next.length === 0) {
    return {
      lines: [line(t("availabilityHub.hub.special.empty")), ...(holidays ? [line(holidays)] : [])],
      detail: null,
    };
  }
  return {
    lines: holidays ? [line(holidays)] : [],
    detail: {
      kind: "exceptions",
      rows: row.next.map((item) => ({
        date: shortDate(item.nextOn, ctx),
        what: t(`availabilityHub.hub.special.kind.${item.kind}`),
      })),
      holidays,
    },
  };
}

function bookingRulesLines(row: BookingRulesRow, { t }: HubTextContext): HubLine[] {
  return [
    line(row.rules ? bookingRulesText(row.rules, t) : t("availabilityHub.hub.booking.empty")),
  ];
}

/** The five rows in words, in hub order. `today` is the venue's date. */
export function hubRowTexts(
  rows: HubRowModels,
  today: string,
  ctx: HubTextContext
): readonly HubRowText[] {
  const { t } = ctx;
  const [regular, seasonal, special, closures, booking] = rows;
  const regularText = regularHoursDetail(regular, ctx);
  const seasonalText = seasonalHoursDetail(seasonal, today, ctx);
  const specialText = specialDatesDetail(special, ctx);
  return [
    {
      row: 1,
      title: t("availabilityHub.hub.regular.title"),
      lines: regularText.lines,
      detail: regularText.detail,
    },
    {
      row: 2,
      title: t("availabilityHub.hub.seasonal.title"),
      lines: seasonalText.lines,
      detail: seasonalText.detail,
    },
    {
      row: 3,
      title: t("availabilityHub.hub.special.title"),
      lines: specialText.lines,
      detail: specialText.detail,
    },
    {
      row: 4,
      title: t("availabilityHub.hub.closures.title"),
      lines: closuresLines(closures, today, ctx),
      detail: null,
    },
    {
      row: 5,
      title: t("availabilityHub.hub.booking.title"),
      lines: bookingRulesLines(booking, ctx),
      detail: null,
    },
  ];
}
