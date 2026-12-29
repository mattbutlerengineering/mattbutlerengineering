import type { TFunction } from "i18next";
import type { ActivityDetail, ActivityItem, ReservationStatus } from "@mbe/types";
import { depositStatusWord, RESERVATION_STATUS_KEYS } from "../components/timeline/status-keys.js";

const K = "activity.summary";

const TABLE_STATUS_KEYS = {
  AVAILABLE: "floorPlan.tableStatus.available",
  OCCUPIED: "floorPlan.tableStatus.occupied",
  DIRTY: "floorPlan.tableStatus.dirty",
  READY: "floorPlan.tableStatus.ready",
} as const;

/** Undefined for a status this build does not know (an API ahead of it). */
type StatusWord = (status: string, t: TFunction) => string | undefined;

const reservationWord: StatusWord = (status, t) =>
  Object.hasOwn(RESERVATION_STATUS_KEYS, status)
    ? t(RESERVATION_STATUS_KEYS[status as ReservationStatus])
    : undefined;

const tableWord: StatusWord = (status, t) =>
  Object.hasOwn(TABLE_STATUS_KEYS, status)
    ? t(TABLE_STATUS_KEYS[status as keyof typeof TABLE_STATUS_KEYS])
    : undefined;

/** Both ends of a status change in words, or `null` unless both are known. */
function change(detail: ActivityDetail, word: StatusWord, t: TFunction) {
  const from = detail.fromStatus && word(detail.fromStatus, t);
  const to = detail.toStatus && word(detail.toStatus, t);
  return from && to ? { from, to } : null;
}

function guestSignalText({ signal, signalMinutes }: ActivityDetail, t: TFunction): string {
  if (signal === "arrived") return t(`${K}.arrived`);
  if (signal !== "running-late") return t(`${K}.guestUpdate`);
  return signalMinutes
    ? t(`${K}.runningLateBy`, { minutes: signalMinutes })
    : t(`${K}.runningLate`);
}

function reservationText(kind: string, detail: ActivityDetail, t: TFunction): string | null {
  const table = detail.tableNumber;
  const party = detail.partySize ? t(`${K}.party`, { size: detail.partySize }) : undefined;
  const line = (...parts: readonly (string | undefined)[]) => parts.filter(Boolean).join(" · ");
  switch (kind) {
    case "created":
      return line(t(`${K}.created`), party, table);
    case "cancelled":
      return line(t(`${K}.cancelled`), party, table);
    case "no_show":
      return line(t(`${K}.noShow`), party, table);
    case "updated":
      return line(t(`${K}.updated`), party, table);
    case "moved":
      return table && detail.movedTable
        ? t(`${K}.movedTo`, { table })
        : line(t(`${K}.moved`), party, table);
    case "status_changed": {
      const words = change(detail, reservationWord, t);
      return line(words ? t(`${K}.status`, words) : t(`${K}.statusChanged`), table);
    }
    case "deposit_transition": {
      const words = change(detail, depositStatusWord, t);
      return line(words ? t(`${K}.deposit`, words) : t(`${K}.depositUpdated`), table);
    }
    case "guest_signal":
      return line(guestSignalText(detail, t), table);
    case "transition_rejected":
      return line(t(`${K}.refused`), table);
    default:
      return null;
  }
}

function tableText(detail: ActivityDetail, t: TFunction): string | null {
  const words = change(detail, tableWord, t);
  if (!words) return null;
  return t(`${K}.table`, { table: detail.tableNumber ?? t(`${K}.unnamedTable`), ...words });
}

/**
 * One Activity entry in the reader's language, worded from its kind and facts. An availability
 * change keeps the text saved with it, and so does an entry this build cannot word.
 */
export function activitySummary(item: ActivityItem, t: TFunction): string {
  const detail = item.detail ?? {};
  const text =
    item.category === "reservation"
      ? reservationText(item.kind, detail, t)
      : item.category === "table"
        ? tableText(detail, t)
        : null;
  return text ?? item.summary;
}
