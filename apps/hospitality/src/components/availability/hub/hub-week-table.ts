import { WEEK_DISPLAY_ORDER } from "../quick-setup-draft.js";
import type { LineHours, RegularWeekLineService } from "../regular-week-line.js";

/** One service's hours on a weekday, as the hub's Day | Hours table lists it. */
export interface WeekHoursService extends LineHours {
  readonly venueServiceId: string;
  readonly name: string;
}

/** Consecutive Monday-first weekdays that share the same services and hours. Empty `services` is Closed. */
export interface WeekHoursRow {
  readonly weekdays: readonly number[];
  readonly services: readonly WeekHoursService[];
}

function hoursOn(service: RegularWeekLineService, weekday: number): WeekHoursService | null {
  if (!service.days.includes(weekday)) return null;
  const change = service.changes.find((c) => c.weekdays.includes(weekday));
  const hours = change ?? service;
  return {
    venueServiceId: service.venueServiceId,
    name: service.name,
    opensAt: hours.opensAt,
    lastSeatingAt: hours.lastSeatingAt,
    closesAt: hours.closesAt,
  };
}

const signature = (services: readonly WeekHoursService[]) =>
  services
    .map((s) => `${s.venueServiceId}:${s.opensAt}:${s.lastSeatingAt}:${s.closesAt}`)
    .join("|");

/**
 * The regular week as scannable rows: Monday first, consecutive identical days grouped, a day
 * with no service left as Closed. Pure: no React.
 */
export function weekHoursRows(services: readonly RegularWeekLineService[]): WeekHoursRow[] {
  const days = WEEK_DISPLAY_ORDER.map((weekday) => ({
    weekday,
    services: services
      .flatMap((service) => {
        const hours = hoursOn(service, weekday);
        return hours ? [hours] : [];
      })
      .sort((a, b) => a.opensAt - b.opensAt || a.name.localeCompare(b.name)),
  }));
  const rows: { weekdays: number[]; services: WeekHoursService[] }[] = [];
  for (const day of days) {
    const last = rows[rows.length - 1];
    if (last && signature(last.services) === signature(day.services)) {
      last.weekdays.push(day.weekday);
    } else {
      rows.push({ weekdays: [day.weekday], services: day.services });
    }
  }
  return rows;
}
