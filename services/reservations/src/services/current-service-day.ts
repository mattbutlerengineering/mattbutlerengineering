import {
  addDays,
  currentServiceDateV2,
  expandSectionBlocks,
  resolveDaySummaryV2,
  serviceDayInstant,
} from "@mbe/availability";
import { loadConfigStateV2, type StoreDbV2 } from "./availability-config-v2.js";
import { prisma } from "./database.js";
import { venueLocalDateString } from "./slot-rules.js";

const MINUTES_PER_DAY = 24 * 60;

/** The venue's hours, or null when they cannot be read; `withoutId` leaves one date rule out. */
export async function loadHours(
  venueId: string,
  now: Date,
  withoutId?: string,
  db: StoreDbV2 = prisma
) {
  const stateV2 = await loadConfigStateV2(db, venueId, now);
  if (!stateV2) return null;
  const { effective } = stateV2;
  return {
    timezone: stateV2.timezone,
    config: {
      ...effective,
      ...(withoutId
        ? { dateExceptions: (effective.dateExceptions ?? []).filter((e) => e.id !== withoutId) }
        : {}),
      availabilityBlocks: expandSectionBlocks(
        effective.availabilityBlocks,
        stateV2.sectionMembership
      ),
    },
    sectionMembership: stateV2.sectionMembership,
  };
}

export async function loadTimezone(venueId: string): Promise<string> {
  const venue = await prisma.venue.findUnique({
    where: { id: venueId },
    select: { ianaTimezone: true },
  });
  return venue?.ianaTimezone ?? "UTC";
}

/** The first instant of a calendar day in the venue's zone. */
export function venueDayStart(date: string, timezone: string): Date {
  // A clock change can skip midnight itself; the hour after it always exists.
  return serviceDayInstant(date, 0, timezone) ?? serviceDayInstant(date, 60, timezone)!;
}

/**
 * The service day "tonight" means: after midnight it is still the day that opened, which the
 * calendar date is not. A venue whose hours cannot be read falls back to its calendar date.
 * `withoutId` reads the hours as if that date rule were not there: a night just closed is still
 * the night that is running.
 */
export async function currentServiceDay(
  venueId: string,
  now: Date,
  withoutId?: string
): Promise<string> {
  const hours = await loadHours(venueId, now, withoutId);
  if (hours) return currentServiceDateV2(hours, now);
  return venueLocalDateString(now, await loadTimezone(venueId));
}

/**
 * When the current service day began: its local midnight, or the moment the night before closed if
 * that service ran past midnight. Whoever joined a walk-in list before this belongs to an earlier
 * day.
 */
export async function serviceDayStart(venueId: string, now: Date): Promise<Date> {
  const hours = await loadHours(venueId, now);
  const timezone = hours?.timezone ?? (await loadTimezone(venueId));
  const startOf = (date: string): Date => {
    let minute = 0;
    if (hours) {
      const lastNight = resolveDaySummaryV2(hours, addDays(date, -1)).services;
      const today = resolveDaySummaryV2(hours, date).services;
      const closed = Math.max(0, ...lastNight.map((s) => s.closesAt - MINUTES_PER_DAY));
      minute = Math.min(closed, ...today.map((s) => s.opensAt));
    }
    // A clock change can skip midnight itself; the hour after it always exists.
    return (
      serviceDayInstant(date, minute, timezone) ?? serviceDayInstant(date, minute + 60, timezone)!
    );
  };
  const date = hours ? currentServiceDateV2(hours, now) : venueLocalDateString(now, timezone);
  const start = startOf(date);
  // Between two services that both run past midnight, the night before is not over yet.
  return start > now ? startOf(addDays(date, -1)) : start;
}
