import type { TFunction } from "i18next";
import type { RecoveryCase, WaitlistStatus } from "@mbe/types";
import type { VenueFormat } from "../../hooks/useVenueFormat.js";

/** Catalog keys for the reservation event kinds the API records (`RESERVATION_EVENT_KINDS`). */
const EVENT_KEYS = {
  created: "recovery.drawer.events.created",
  status_changed: "recovery.drawer.events.statusChanged",
  cancelled: "timeline.status.cancelled",
  no_show: "timeline.status.noShow",
  moved: "recovery.drawer.events.moved",
  updated: "recovery.drawer.events.updated",
  deposit_transition: "recovery.drawer.events.depositTransition",
  transition_rejected: "recovery.drawer.events.transitionRejected",
  guest_signal: "recovery.drawer.events.guestSignal",
} as const;

const WAITLIST_KEYS = {
  waiting: "recovery.drawer.waitlistStatus.waiting",
  notified: "waitlist.row.notified",
  seated: "recovery.drawer.waitlistStatus.seated",
  expired: "recovery.drawer.waitlistStatus.expired",
  cancelled: "recovery.drawer.waitlistStatus.cancelled",
} as const satisfies Record<WaitlistStatus, string>;

/** Cases the desk still owes an answer on. */
export function isWaiting({ status }: Pick<RecoveryCase, "status">): boolean {
  return status === "OPEN" || status === "DRAFTED";
}

/** For a value this build has no word for (an API ahead of it): the raw value, readable. */
export function humanize(value: string): string {
  return value.replace(/_/g, " ").toLowerCase();
}

/** When a reservation event happened: its date too, since a booking can be weeks old. */
export const EVENT_TIME: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

export const VISIT_TIME: Intl.DateTimeFormatOptions = { weekday: "short", ...EVENT_TIME };

/** The visit a case is about: "Fri, Nov 20, 6:00 PM · Party of 4 · T4". Null without a booking. */
export function visitLine(
  { evidenceSnapshot }: RecoveryCase,
  fmt: VenueFormat,
  t: TFunction
): string | null {
  const { reservation } = evidenceSnapshot;
  if (!reservation) return null;
  return [
    fmt.formatInstant(reservation.startTime, VISIT_TIME),
    t("reservations.partyOf", { size: reservation.partySize }),
    reservation.tableName,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function eventWord(kind: string, t: TFunction): string {
  return Object.hasOwn(EVENT_KEYS, kind)
    ? t(EVENT_KEYS[kind as keyof typeof EVENT_KEYS])
    : humanize(kind);
}

export function waitlistWord(status: string, t: TFunction): string {
  return Object.hasOwn(WAITLIST_KEYS, status)
    ? t(WAITLIST_KEYS[status as WaitlistStatus])
    : humanize(status);
}

const TAG_KEYS = {
  food: "publicFeedback.tags.food",
  service: "publicFeedback.tags.service",
  atmosphere: "publicFeedback.tags.atmosphere",
  value: "publicFeedback.tags.value",
  pacing: "publicFeedback.tags.pacing",
  drinks: "publicFeedback.tags.drinks",
} as const;

const tagWord = (tag: string, t: TFunction): string =>
  Object.hasOwn(TAG_KEYS, tag) ? t(TAG_KEYS[tag as keyof typeof TAG_KEYS]) : tag;

/** The topics the guest picked, in the reader's language: "Service, Pacing". */
export const tagWords = (tags: readonly string[], t: TFunction): string =>
  tags.map((tag) => tagWord(tag, t)).join(", ");

/** The longest comment used as a title; guests may write up to 2,000 characters. */
const TITLE_MAX = 140;

/**
 * What a case is about. The API's own line for low feedback ("2-star feedback: …") is always
 * English, so it is worded here from the feedback itself; a summary a person wrote stays.
 */
export function caseSummary({ summary, evidenceSnapshot }: RecoveryCase, t: TFunction): string {
  const { feedback } = evidenceSnapshot;
  if (!feedback || !summary.startsWith(`${feedback.rating}-star feedback`)) return summary;
  const comment = feedback.comment?.trim();
  if (comment) {
    // By character, not code unit, so an emoji is never cut in half.
    const characters = [...comment];
    if (characters.length <= TITLE_MAX) return comment;
    return `${characters.slice(0, TITLE_MAX).join("").trimEnd()}…`;
  }
  return tagWords(feedback.tags, t) || t("recovery.noComment");
}
