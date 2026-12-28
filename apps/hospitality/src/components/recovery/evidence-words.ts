import type { TFunction } from "i18next";
import type { WaitlistStatus } from "@mbe/types";

/** Catalog keys for the reservation event kinds the API records (`RESERVATION_EVENT_KINDS`). */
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

const WAITLIST_KEYS = {
  waiting: "recovery.drawer.waitlistStatus.waiting",
  notified: "recovery.drawer.waitlistStatus.notified",
  seated: "recovery.drawer.waitlistStatus.seated",
  expired: "recovery.drawer.waitlistStatus.expired",
  cancelled: "recovery.drawer.waitlistStatus.cancelled",
} as const satisfies Record<WaitlistStatus, string>;

/** For a value this build has no word for (an API ahead of it): the raw value, readable. */
export function humanize(value: string): string {
  return value.replace(/_/g, " ").toLowerCase();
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
