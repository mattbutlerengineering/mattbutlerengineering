import type { BookingStep } from "./useBookingFlow.js";

/** Query param that records the guest's current booking step for browser Back/Forward. */
export const BOOKING_STEP_PARAM = "step";

/**
 * History identity for the widget. `table-choice` is still the time-slot step
 * in the reducer, but it is a distinct screen the guest can Back out of.
 */
export type BookingHistoryStep = BookingStep | "table-choice";

const HISTORY_STEPS: ReadonlySet<string> = new Set([
  "date-party",
  "time-slot",
  "table-choice",
  "guest-details",
  "payment",
  "confirmation",
  "waitlist-join",
  "waitlist-confirmation",
  "time-waitlist-join",
  "time-waitlist-status",
  "slot-alert-join",
  "slot-alert-confirmation",
]);

const STEP_ORDER: readonly BookingHistoryStep[] = [
  "date-party",
  "time-slot",
  "table-choice",
  "guest-details",
  "payment",
  "confirmation",
];

export interface BookingHistorySession {
  hold: boolean;
  reservation: boolean;
  payment: boolean;
  tableChoice: boolean;
}

function isBookingHistoryStep(value: string | null): value is BookingHistoryStep {
  return value !== null && HISTORY_STEPS.has(value);
}

/** Reads `?step=` from a search string (`location.search` or a bare query). */
export function readBookingHistoryStep(search: string): BookingHistoryStep | null {
  const query = search.startsWith("?") ? search.slice(1) : search;
  const value = new URLSearchParams(query).get(BOOKING_STEP_PARAM);
  return isBookingHistoryStep(value) ? value : null;
}

/**
 * Returns `href` with `?step=` set to `step`, preserving every other query
 * param. The first step omits the param so a fresh booking URL stays clean.
 */
export function bookingHistoryUrl(href: string, step: BookingHistoryStep): string {
  const url = new URL(href);
  if (step === "date-party") url.searchParams.delete(BOOKING_STEP_PARAM);
  else url.searchParams.set(BOOKING_STEP_PARAM, step);
  return url.toString();
}

export function historyStepFromFlow(step: BookingStep, tableChoice: boolean): BookingHistoryStep {
  return step === "time-slot" && tableChoice ? "table-choice" : step;
}

export function isLaterHistoryStep(next: BookingHistoryStep, current: BookingHistoryStep): boolean {
  const nextIndex = STEP_ORDER.indexOf(next);
  const currentIndex = STEP_ORDER.indexOf(current);
  if (nextIndex === -1 || currentIndex === -1) return next !== current;
  return nextIndex > currentIndex;
}

/**
 * Picks the step the widget can actually show. A direct load of a later-step
 * URL has no hold or reservation, so it falls back to the first valid step.
 */
export function resolveHistoryStep(
  requested: BookingHistoryStep | null,
  session: BookingHistorySession
): BookingHistoryStep {
  if (session.reservation) {
    return !requested || requested === "confirmation" ? "confirmation" : requested;
  }
  if (!requested || requested === "date-party") return "date-party";

  if (requested === "confirmation") return "date-party";

  if (requested === "payment") {
    if (session.hold && session.payment) return "payment";
    if (session.hold) return "guest-details";
    return "date-party";
  }

  if (requested === "guest-details") {
    // In-session Forward after Back may need to re-hold; the widget does that.
    return "guest-details";
  }

  if (requested === "table-choice") {
    return session.tableChoice ? "table-choice" : "time-slot";
  }

  if (
    requested === "time-slot" ||
    requested === "waitlist-join" ||
    requested === "waitlist-confirmation" ||
    requested === "time-waitlist-join" ||
    requested === "time-waitlist-status" ||
    requested === "slot-alert-join" ||
    requested === "slot-alert-confirmation"
  ) {
    // A later-step URL on a fresh load has no in-memory listing, so the
    // first valid screen is still date and party. Callers that already
    // advanced pass the live step through separately.
    return requested === "time-slot" ? "time-slot" : requested;
  }

  return "date-party";
}

/**
 * Deep-link / first-paint resolution: without an in-progress session, every
 * later step falls back to date and party.
 */
export function resolveInitialHistoryStep(
  requested: BookingHistoryStep | null,
  session: BookingHistorySession
): BookingHistoryStep {
  if (session.reservation) return "confirmation";
  if (session.hold && requested === "guest-details") return "guest-details";
  if (session.hold && requested === "payment" && session.payment) return "payment";
  return "date-party";
}
