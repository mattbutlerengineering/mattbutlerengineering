import {
  addDays,
  currentServiceDateV2,
  expandSectionBlocks,
  localDateTimeOf,
  owningServiceDateV2,
  resolveDaySummaryV2,
} from "@mbe/availability";
import type { Reservation } from "@mbe/types";
import { todayIn, type ApiClient } from "./gen-tool-helpers.js";

/** The most rows the API returns in one page. */
const MAX_PAGE_SIZE = 100;

type AvailabilityConfigV2 = Awaited<ReturnType<ApiClient["availability"]["getConfigV2"]>>["config"];

function snapshotOf(config: AvailabilityConfigV2, timezone: string) {
  return {
    timezone,
    config: {
      ...config,
      availabilityBlocks: expandSectionBlocks(config.availabilityBlocks, new Map()),
    },
    sectionMembership: new Map(),
  };
}

/** The service day that is running at `now`: after midnight, still the day that opened (ADR-029). */
export function serviceDayFrom(
  config: AvailabilityConfigV2,
  timeZone: string | undefined,
  now: Date
): string {
  return currentServiceDateV2(snapshotOf(config, timeZone ?? "UTC"), now);
}

/** The service day that owns a start time (ISO); undefined when none does or the hours are unknown. */
export type ServiceDayOf = (start: string) => string | undefined;

/**
 * Which night a booking belongs to, from the venue's hours: 00:30 on Saturday is Friday's when
 * Friday's service is still open (ADR-029). The server refuses a booking dated any other day.
 */
export async function serviceDaysOf(
  api: ApiClient,
  venueId: string,
  timeZone: string | undefined
): Promise<ServiceDayOf> {
  try {
    const { config } = await api.availability.getConfigV2(venueId);
    const snapshot = snapshotOf(config, timeZone ?? "UTC");
    return (start) => owningServiceDateV2(snapshot, new Date(start));
  } catch {
    return () => undefined;
  }
}

/**
 * The service day "tonight" means, from the venue's hours. Falls back to the calendar day when they
 * cannot be read; the tool's answer names the date.
 */
export async function currentServiceDayOf(
  api: ApiClient,
  venueId: string,
  timeZone: string | undefined
): Promise<string> {
  const now = new Date();
  try {
    const { config } = await api.availability.getConfigV2(venueId);
    return serviceDayFrom(config, timeZone, now);
  } catch {
    return todayIn(timeZone, now);
  }
}

const LAST_SERVICE_LOOKBACK_DAYS = 7;

/** The service day that last opened, from the venue's own ADR-041 V2 hours. */
export function lastNightFrom(config: AvailabilityConfigV2, timeZone: string, now: Date): string {
  const snapshot = snapshotOf(config, timeZone);
  const local = localDateTimeOf(now, timeZone);
  const opensAts = resolveDaySummaryV2(snapshot, local.date).services.map((s) => s.opensAt);
  if (opensAts.length > 0 && local.minute >= Math.min(...opensAts)) {
    return currentServiceDateV2(snapshot, now);
  }
  for (let back = 1; back <= LAST_SERVICE_LOOKBACK_DAYS; back += 1) {
    const date = addDays(local.date, -back);
    if (resolveDaySummaryV2(snapshot, date).services.length > 0) return date;
  }
  return addDays(local.date, -1);
}

/**
 * The service day "tonight" or "last night" means: the one that last opened. After midnight that is
 * still yesterday's. Throws when the hours or the time zone are unavailable: the caller must report
 * that, never fall back to the calendar day.
 */
export async function lastNightOf(
  api: ApiClient,
  venueId: string,
  timeZone: string | undefined
): Promise<string> {
  if (!timeZone) throw new Error("The venue's time zone is unknown");
  const { config } = await api.availability.getConfigV2(venueId);
  return lastNightFrom(config, timeZone, new Date());
}

/** Every booking of one service day, page by page. */
export async function listDayReservations(
  api: ApiClient,
  params: { venueId: string; date: string; status?: Reservation["status"] }
): Promise<Reservation[]> {
  const rows: Reservation[] = [];
  for (let page = 1; ; page += 1) {
    const response = await api.reservations.list({ ...params, page, limit: MAX_PAGE_SIZE });
    rows.push(...response.data);
    if (!response.pagination?.hasNext) return rows;
  }
}
