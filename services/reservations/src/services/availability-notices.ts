import {
  resolveDayV2,
  type BookingSnapshotV2,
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
        message: pause.guestMessage ?? fallback,
        ...(callable ? { phone: callable } : {}),
      },
    };
  }
  const noService = day.services.length === 0 && !unconfigured;
  const closedByRule = noService || day.closures.some((band) => band.targetKind !== "tables");
  if (!closedByRule) return {};
  const seatings = typeof seatingCount === "function" ? seatingCount() : seatingCount;
  if (seatings > 0) return {};
  // An online-only block leaves the doors open, so it must not read as "closed" to a walk-in.
  const allDay =
    noService ||
    day.closures.some(
      (band) => band.targetKind === "venue" && band.from <= 0 && band.to >= MINUTES_PER_DAY
    );
  return {
    closure: {
      message: day.guestMessage ?? DEFAULT_CLOSURE_MESSAGE,
      ...(allDay ? { allDay } : {}),
    },
  };
}
