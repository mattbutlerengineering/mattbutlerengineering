import {
  openWindowsOf,
  resolveDayV2,
  serviceDayInstant,
  type BookingSnapshotV2,
  type OpenWindow,
  type ServiceDate,
  MINUTES_PER_DAY,
} from "@mbe/availability";
import type { AvailabilityClosure, BookingPaused } from "@mbe/types";

/**
 * What a guest is told about a date beyond its slots (ADR-041): a closure
 * message for a closed date, or the "online booking paused" notice while a
 * pause-until-reopened is in force. Pure: reads the snapshot the slots were listed from.
 */

export const DEFAULT_CLOSURE_MESSAGE = "Closed on this date.";
export const PAUSED_CALL_MESSAGE = "Online booking is paused right now.";
export const PAUSED_MESSAGE = "Not taking reservations right now.";

export interface DayNotices {
  closure?: AvailabilityClosure;
  bookingPaused?: BookingPaused;
}

/** Staff paused the waitlist for the whole service day, or for a time that is running now. */
export function isWaitlistPaused(
  snapshot: Pick<BookingSnapshotV2, "config" | "timezone" | "sectionMembership">,
  serviceDate: ServiceDate,
  now: Date
): boolean {
  const day = resolveDayV2(snapshot, serviceDate);
  if (!day.bookingOpen.waitlist) return true;
  return day.closures.some((band) => {
    if (band.targetKind !== "booking" || !band.bookingTypes?.includes("waitlist")) return false;
    const from = serviceDayInstant(serviceDate, band.from, snapshot.timezone);
    const to = serviceDayInstant(serviceDate, band.to, snapshot.timezone);
    return from !== null && to !== null && from <= now && now < to;
  });
}

/** Reads folded `AvailabilityBlock`s and `DateException`s for a date's guest notices. */
export function dayNoticesV2(
  snapshot: BookingSnapshotV2,
  serviceDate: ServiceDate,
  phone: string | null,
  seatingCount: number | (() => number),
  unconfigured = false
): DayNotices {
  const day = resolveDayV2(snapshot, serviceDate);
  const pausedRuleIds = new Set(
    day.closures
      .filter((band) => band.targetKind === "booking" && band.bookingTypes?.includes("online"))
      .map((band) => band.ruleId)
  );
  const pause = snapshot.config.availabilityBlocks.find(
    (block) =>
      pausedRuleIds.has(block.id) &&
      block.targetKind === "channel" &&
      block.endsOn == null &&
      block.window == null
  );
  if (pause) {
    const phoneOpen =
      day.bookingOpen.phone && day.services.some((s) => s.bookingTypes.includes("phone"));
    const callable = phoneOpen && phone ? phone : undefined;
    const fallback = callable ? PAUSED_CALL_MESSAGE : PAUSED_MESSAGE;
    return {
      bookingPaused: {
        ...noticeText(pause.guestMessage, fallback),
        ...(callable ? { phone: callable } : {}),
      },
    };
  }
  const noService = day.services.length === 0 && !unconfigured;
  const closedByRule = noService || day.closures.some((band) => band.targetKind !== "tables");
  if (!closedByRule) return {};
  const seatings = typeof seatingCount === "function" ? seatingCount() : seatingCount;
  if (seatings > 0) return {};
  const allDay = isShutAllDay(day, unconfigured);
  return {
    closure: {
      ...noticeText(day.guestMessage, DEFAULT_CLOSURE_MESSAGE),
      ...(allDay ? { allDay } : {}),
    },
  };
}

/** The venue's own words, or our English default marked so a screen can word it itself (#14787). */
function noticeText(
  guestMessage: string | null | undefined,
  fallback: string
): { message: string; isDefault?: true } {
  return guestMessage ? { message: guestMessage } : { message: fallback, isDefault: true };
}

/** The venue itself is shut: an online-only block leaves the doors open to a walk-in. */
function isShutAllDay(day: ReturnType<typeof resolveDayV2>, unconfigured: boolean): boolean {
  return (
    (day.services.length === 0 && !unconfigured) ||
    day.closures.some(
      (band) => band.targetKind === "venue" && band.from <= 0 && band.to >= MINUTES_PER_DAY
    )
  );
}

/** The hours the venue really keeps on a date; `undefined` when it never set any (#14540). */
export function openHoursV2(
  snapshot: BookingSnapshotV2,
  serviceDate: ServiceDate,
  unconfigured = false
): readonly OpenWindow[] | undefined {
  const day = resolveDayV2(snapshot, serviceDate);
  if (isShutAllDay(day, unconfigured)) return [];
  return unconfigured
    ? undefined
    : openWindowsOf(day.services, day.closures, { splitBetweenServices: true });
}

/**
 * The all-day closure on a date, whatever else the day says. An online pause replaces the
 * closure notice on a date's slots, but the dates listings must still report a shut venue.
 */
export function allDayClosureV2(
  snapshot: BookingSnapshotV2,
  serviceDate: ServiceDate,
  unconfigured = false
): AvailabilityClosure | undefined {
  const day = resolveDayV2(snapshot, serviceDate);
  if (!isShutAllDay(day, unconfigured)) return undefined;
  return { ...noticeText(day.guestMessage, DEFAULT_CLOSURE_MESSAGE), allDay: true };
}
