import type {
  OverflowSiblingAvailability,
  PublicOverflowAvailabilityResponse,
  Venue,
} from "@mbe/types";
import { VenueGroupSettingsSchema } from "@mbe/types";
import { prisma } from "./database.js";
import { assumeAppRole } from "./assume-app-role.js";
import { runWithVenueContext } from "./venue-context-store.js";
import type { DayAvailability } from "./availability.js";
import type { SnapshotLogger } from "./availability-snapshot.js";

/** Maximum number of sister venues queried per overflow lookup (#13701). */
export const MAX_OVERFLOW_SIBLINGS = 5;

const MINUTES_PER_DAY = 24 * 60;
const MS_PER_DAY = 86_400_000;
const HAS_EXPLICIT_OFFSET_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const NAIVE_LOCAL_ISO_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/;

const localDateTimeFormatters = new Map<string, Intl.DateTimeFormat>();

function getLocalDateTimeFormatter(ianaTimezone: string): Intl.DateTimeFormat {
  let formatter = localDateTimeFormatters.get(ianaTimezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: ianaTimezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    localDateTimeFormatters.set(ianaTimezone, formatter);
  }
  return formatter;
}

/** Resolves a slot timestamp (UTC ISO or naive venue-local ISO) to its venue-local civil date and minute. */
export function slotLocalDateAndMinute(
  slotTime: string,
  ianaTimezone: string
): { date: string; minute: number } | null {
  if (HAS_EXPLICIT_OFFSET_RE.test(slotTime)) {
    const instant = new Date(slotTime);
    if (Number.isNaN(instant.getTime())) return null;
    const parts = getLocalDateTimeFormatter(ianaTimezone).formatToParts(instant);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    const hour = Number(parts.find((p) => p.type === "hour")?.value);
    const minute = Number(parts.find((p) => p.type === "minute")?.value);
    if (!year || !month || !day || Number.isNaN(hour) || Number.isNaN(minute)) return null;
    return { date: `${year}-${month}-${day}`, minute: hour * 60 + minute };
  }
  const match = NAIVE_LOCAL_ISO_RE.exec(slotTime);
  if (!match) return null;
  const [, date, hh, mm] = match;
  return { date: date!, minute: Number(hh) * 60 + Number(mm) };
}

/** Whole-day delta (`targetDate - baseDate`) between two YYYY-MM-DD civil dates. */
export function civilDayOffset(targetDate: string, baseDate: string): number {
  const targetMs = Date.parse(`${targetDate}T00:00:00.000Z`);
  const baseMs = Date.parse(`${baseDate}T00:00:00.000Z`);
  return Math.round((targetMs - baseMs) / MS_PER_DAY);
}

/** Minimal sibling venue projection read via `app_cross_venue_venues` (zero internal settings/PII). */
export interface OverflowSiblingVenue {
  id: string;
  name: string;
  slug: string;
  ianaTimezone: string;
  hostEmergencyClose: boolean;
}

interface SiblingVenueRow {
  id: string;
  name: string;
  slug: string;
  iana_timezone: string;
  host_emergency_close: boolean;
}

/**
 * Lists up to `MAX_OVERFLOW_SIBLINGS` open sibling venues within `venueGroupId`
 * through ADR-026 §3.1's `app_cross_venue_venues()` escape hatch (safe under
 * `FORCE ROW LEVEL SECURITY` when running as `app_reservations`).
 */
export async function listOverflowSiblings(
  venueGroupId: string,
  primaryVenueId: string
): Promise<OverflowSiblingVenue[]> {
  const rows = await prisma.$transaction(async (tx) => {
    await assumeAppRole(tx);
    return tx.$queryRaw<SiblingVenueRow[]>`
      SELECT v.id, v.name, v.slug, v.iana_timezone, v.host_emergency_close
      FROM app_cross_venue_venues(${venueGroupId}::text) v
      WHERE v.id <> ${primaryVenueId}
        AND v.host_emergency_close = false
      ORDER BY v.name ASC
      LIMIT ${MAX_OVERFLOW_SIBLINGS}`;
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    ianaTimezone: row.iana_timezone,
    hostEmergencyClose: row.host_emergency_close,
  }));
}

export interface GroupOverflowInput {
  primaryVenue: Pick<Venue, "id" | "slug" | "venueGroupId" | "venueGroup">;
  date: string;
  partySize: number;
  preferredTime: string;
  logger?: SnapshotLogger;
}

export interface GroupOverflowDeps {
  getDayAvailability: (
    venueId: string,
    date: string,
    partySize: number,
    duration?: number,
    options?: { logger?: SnapshotLogger }
  ) => Promise<DayAvailability>;
  listSiblings?: (venueGroupId: string, primaryVenueId: string) => Promise<OverflowSiblingVenue[]>;
}

function parsePreferredMinute(preferredTime: string): number {
  const [hh, mm] = preferredTime.split(":").map(Number);
  return (hh ?? 0) * 60 + (mm ?? 0);
}

function filterSlotsInWindow(
  slots: DayAvailability["slots"],
  serviceDate: string,
  requestedMinute: number,
  windowMinutes: number,
  ianaTimezone: string
): string[] {
  const seen = new Set<string>();
  const matched: string[] = [];
  for (const slot of slots) {
    if (!slot.available) continue;
    const local = slotLocalDateAndMinute(slot.time, ianaTimezone);
    if (!local) continue;
    const dayOffset = civilDayOffset(local.date, serviceDate);
    if (dayOffset < -1 || dayOffset > 1) continue;
    const relativeMinute = dayOffset * MINUTES_PER_DAY + local.minute;
    // The asked time is a clock time: 00:30 may be the end of this service day, not its start.
    const distance = Math.min(
      Math.abs(relativeMinute - requestedMinute),
      Math.abs(relativeMinute - requestedMinute - MINUTES_PER_DAY)
    );
    if (distance > windowMinutes) continue;
    if (seen.has(slot.time)) continue;
    seen.add(slot.time);
    matched.push(slot.time);
  }
  return matched;
}

/**
 * Resolves public sister-venue overflow slots within `±overflowWindowMinutes`
 * for a sold-out primary venue (#13701).
 *
 * - Returns `{ siblings: [] }` when the venue has no group, settings fail to
 *   parse, or `crossVenueOverflowEnabled !== true`.
 * - Excludes the primary venue, `hostEmergencyClose === true` siblings, closed
 *   dates (`closure`), and paused booking (`bookingPaused`).
 * - Caps sibling lookups at `MAX_OVERFLOW_SIBLINGS` (5).
 * - Queries each sibling strictly inside its own `runWithVenueContext(sibling.id, ...)`.
 * - Returns strictly `{ name, slug, ianaTimezone, slots }` (zero PII, zero table IDs).
 */
export async function getOverflowAvailability(
  input: GroupOverflowInput,
  deps: GroupOverflowDeps
): Promise<PublicOverflowAvailabilityResponse> {
  const { primaryVenue, date, partySize, preferredTime, logger } = input;
  if (!primaryVenue.venueGroupId || !primaryVenue.venueGroup) {
    return { siblings: [] };
  }

  const parsedSettings = VenueGroupSettingsSchema.safeParse(primaryVenue.venueGroup.settings ?? {});
  if (!parsedSettings.success || !parsedSettings.data.crossVenueOverflowEnabled) {
    return { siblings: [] };
  }

  const windowMinutes = parsedSettings.data.overflowWindowMinutes;
  const requestedMinute = parsePreferredMinute(preferredTime);
  const fetchSiblings = deps.listSiblings ?? listOverflowSiblings;

  const candidates = await fetchSiblings(primaryVenue.venueGroupId, primaryVenue.id);
  const eligibleSiblings = candidates
    .filter(
      (sibling) =>
        sibling.id !== primaryVenue.id &&
        sibling.slug !== primaryVenue.slug &&
        !sibling.hostEmergencyClose
    )
    .slice(0, MAX_OVERFLOW_SIBLINGS);

  if (eligibleSiblings.length === 0) {
    return { siblings: [] };
  }

  const results = await Promise.all(
    eligibleSiblings.map(async (sibling): Promise<OverflowSiblingAvailability | null> => {
      try {
        const day = await runWithVenueContext(sibling.id, () =>
          deps.getDayAvailability(sibling.id, date, partySize, undefined, { logger })
        );
        if (day.closure || day.bookingPaused) {
          return null;
        }
        const slots = filterSlotsInWindow(
          day.slots,
          date,
          requestedMinute,
          windowMinutes,
          sibling.ianaTimezone
        );
        if (slots.length === 0) {
          return null;
        }
        return {
          name: sibling.name,
          slug: sibling.slug,
          ianaTimezone: sibling.ianaTimezone,
          slots,
        };
      } catch (err) {
        logger?.warn?.(
          { err, siblingId: sibling.id },
          "group-overflow: sibling availability lookup failed"
        );
        return null;
      }
    })
  );

  return {
    siblings: results.filter((entry): entry is OverflowSiblingAvailability => entry !== null),
  };
}
