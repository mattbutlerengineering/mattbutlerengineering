import type { TFunction } from "i18next";

const EVENT_KEYS = {
  created: "recovery.drawer.events.created",
  status_changed: "recovery.drawer.events.statusChanged",
  cancelled: "recovery.drawer.events.cancelled",
  no_show: "recovery.drawer.events.noShow",
  moved: "recovery.drawer.events.moved",
  updated: "recovery.drawer.events.updated",
  deposit_transition: "recovery.drawer.events.depositTransition",
  transition_rejected: "recovery.drawer.events.transitionRejected",
  guest_signal: "recovery.drawer.events.guestSignal",
} as const;

const WAITLIST_STATUS_KEYS = {
  waiting: "recovery.drawer.waitlistStatus.waiting",
  notified: "recovery.drawer.waitlistStatus.notified",
  seated: "recovery.drawer.waitlistStatus.seated",
  expired: "recovery.drawer.waitlistStatus.expired",
  cancelled: "recovery.drawer.waitlistStatus.cancelled",
} as const;

/** A value this build does not know (an API ahead of it): the raw word, readable. */
function humanize(value: string): string {
  return value.replace(/_/g, " ").toLowerCase();
}

/** What happened to the booking, in the staff member's language. */
export function eventWord(kind: string, t: TFunction): string {
  return kind in EVENT_KEYS ? t(EVENT_KEYS[kind as keyof typeof EVENT_KEYS]) : humanize(kind);
}

/** A waitlist entry's state inside a sentence. */
export function waitlistStatusWord(value: string, t: TFunction): string {
  return value in WAITLIST_STATUS_KEYS
    ? t(WAITLIST_STATUS_KEYS[value as keyof typeof WAITLIST_STATUS_KEYS])
    : humanize(value);
}
