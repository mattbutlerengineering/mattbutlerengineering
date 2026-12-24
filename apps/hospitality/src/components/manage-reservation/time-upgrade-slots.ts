import { MINUTES_PER_DAY, addDays, localDateTimeOf, serviceDayInstant } from "@mbe/availability";
import type { TimeSlot, TimeUpgradeNotificationChannel } from "@mbe/types";

const MS_PER_MINUTE = 60_000;
const DEFAULT_CUTOFF_MS = 2 * 60 * MS_PER_MINUTE;
const STEP_MINUTES = 30;
const MAX_LOOKBACK_MINUTES = 4 * 60;
const TIME_RE = /^(\d{2}):(\d{2})$/;

export interface TargetTimeCandidate {
  /** Exact UTC ISO instant (`targetStartTime`). */
  readonly iso: string;
  /** Venue-local wall-clock time (`HH:mm`). */
  readonly localTime: string;
  /** Effective UTC ISO cutoff guaranteed strictly before both original and target start. */
  readonly expiresAt: string;
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : `${n}`);

function formatClock(minute: number): string {
  const normalized = ((minute % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(normalized / 60))}:${pad2(normalized % 60)}`;
}

function parseClockMinutes(hhmm: string): number | null {
  const match = TIME_RE.exec(hhmm.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

/**
 * Returns a UTC ISO cutoff strictly before both `originalStartTime` and
 * `targetStartTime`. Uses `cutoffAt` from the server when provided, otherwise
 * falls back to `originalStartTime - 2h`.
 */
export function computeEffectiveCutoffIso(
  cutoffAt: string | undefined,
  targetStartTime: string,
  originalStartTime: string
): string | null {
  const originalMs = Date.parse(originalStartTime);
  const targetMs = Date.parse(targetStartTime);
  if (Number.isNaN(originalMs) || Number.isNaN(targetMs)) return null;

  const parsedCutoff = cutoffAt ? Date.parse(cutoffAt) : Number.NaN;
  const baseCutoffMs = Number.isNaN(parsedCutoff) ? originalMs - DEFAULT_CUTOFF_MS : parsedCutoff;
  const ceilingMs = Math.min(originalMs, targetMs) - MS_PER_MINUTE;
  const effectiveMs = Math.min(baseCutoffMs, ceilingMs);
  if (!Number.isFinite(effectiveMs)) return null;
  return new Date(effectiveMs).toISOString();
}

/**
 * Builds deduplicated, chronologically sorted earlier target-time choices on
 * the reservation's service date using DST-safe conversions from
 * `@mbe/availability`.
 */
export function computeTargetTimeCandidates(input: {
  serviceDate: string;
  originalStartTime: string;
  ianaTimezone: string;
  cutoffAt?: string;
  preferredTime?: string | null;
  candidateSlots?: readonly TimeSlot[];
  now?: Date;
}): TargetTimeCandidate[] {
  const originalMs = Date.parse(input.originalStartTime);
  if (Number.isNaN(originalMs) || !input.ianaTimezone) return [];

  const nowMs = (input.now ?? new Date()).getTime();
  const startLocal = localDateTimeOf(new Date(originalMs), input.ianaTimezone);
  // Overnight service continues past minute 1439 on the same service date.
  const nextCivilDate = addDays(input.serviceDate, 1);
  const overnight = startLocal.date === nextCivilDate;
  const startMinute = startLocal.minute + (overnight ? MINUTES_PER_DAY : 0);
  const byIso = new Map<string, string>();

  const considerInstant = (date: Date) => {
    const ms = date.getTime();
    if (Number.isNaN(ms) || ms >= originalMs || ms <= nowMs) return;
    const effective = computeEffectiveCutoffIso(
      input.cutoffAt,
      date.toISOString(),
      input.originalStartTime
    );
    if (!effective || Date.parse(effective) <= nowMs) return;
    const local = localDateTimeOf(date, input.ianaTimezone);
    // Match the time-upgrade API's venue-local bounds for search offers.
    if (local.date !== input.serviceDate && local.date !== nextCivilDate) return;
    const iso = date.toISOString();
    if (!byIso.has(iso)) {
      byIso.set(iso, formatClock(local.minute));
    }
  };

  const considerLocalClock = (hhmm: string) => {
    const minute = parseClockMinutes(hhmm);
    if (minute === null) return;
    const date = minute <= startLocal.minute ? startLocal.date : input.serviceDate;
    const resolved = serviceDayInstant(date, minute, input.ianaTimezone);
    if (resolved) {
      considerInstant(resolved);
    }
  };

  // Include explicit earlier slots from the guest's search results.
  if (input.candidateSlots) {
    for (const slot of input.candidateSlots) {
      considerInstant(new Date(slot.time));
    }
  }

  // Include the guest's preferred search time when it is earlier and valid.
  if (input.preferredTime) {
    considerLocalClock(input.preferredTime);
  }

  // Offer standard 30-minute earlier increments up to 4 hours before start.
  const earliestMs = originalMs - MAX_LOOKBACK_MINUTES * MS_PER_MINUTE;
  const roundedStart = Math.floor((startMinute - 1) / STEP_MINUTES) * STEP_MINUTES;
  for (let delta = 0; delta <= MAX_LOOKBACK_MINUTES; delta += STEP_MINUTES) {
    const candidateMinute = roundedStart - delta;
    if (candidateMinute < 0) break;
    const resolved = serviceDayInstant(input.serviceDate, candidateMinute, input.ianaTimezone);
    if (!resolved) continue;
    if (resolved.getTime() < earliestMs) continue;
    considerInstant(resolved);
  }

  return [...byIso.entries()]
    .map(([iso, localTime]) => ({
      iso,
      localTime,
      expiresAt: computeEffectiveCutoffIso(input.cutoffAt, iso, input.originalStartTime)!,
    }))
    .filter((entry) => Boolean(entry.expiresAt))
    .sort((a, b) => Date.parse(a.iso) - Date.parse(b.iso));
}

export type NotificationChannelKey =
  | "timeUpgrades.guest.notificationEmailAndSms"
  | "timeUpgrades.guest.notificationEmail"
  | "timeUpgrades.guest.notificationSms"
  | "timeUpgrades.guest.notificationNone";

export function resolveNotificationChannelKey(
  channels: readonly TimeUpgradeNotificationChannel[]
): NotificationChannelKey {
  const hasEmail = channels.includes("email");
  const hasSms = channels.includes("sms");
  if (hasEmail && hasSms) return "timeUpgrades.guest.notificationEmailAndSms";
  if (hasEmail) return "timeUpgrades.guest.notificationEmail";
  if (hasSms) return "timeUpgrades.guest.notificationSms";
  return "timeUpgrades.guest.notificationNone";
}
