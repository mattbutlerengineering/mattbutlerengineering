import type { TFunction } from "i18next";
import type { ActivityDetail, ActivityItem, ReservationStatus } from "@mbe/types";
import { changeSummaryText } from "../components/availability/change-summary-text.js";
import {
  DEPOSIT_STATUS_KEYS,
  depositStatusWord,
  RESERVATION_STATUS_KEYS,
} from "../components/timeline/status-keys.js";
import type { VenueFormat } from "../hooks/useVenueFormat.js";
import { searchText } from "./search-text.js";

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
 * One Activity entry in the reader's language, worded from its kind and facts. An entry this
 * build cannot word keeps the text saved with it.
 */
export function activitySummary(item: ActivityItem, t: TFunction, format: VenueFormat): string {
  const detail = item.detail ?? {};
  const text =
    item.category === "reservation"
      ? reservationText(item.kind, detail, t)
      : item.category === "table"
        ? tableText(detail, t)
        : detail.change
          ? changeSummaryText(detail.change, format, t)
          : null;
  return text ?? item.summary;
}

const codesFor = <Key extends string>(group: string, keys: Readonly<Record<string, Key>>) =>
  Object.entries<Key>(keys).map(([status, key]) => [`${group}:${status}`, key] as const);

const CHANGE = "availability.history";

/** The code the API knows an entry by, with a catalog text the page shows on such an entry. */
const SHOWN_TEXTS = [
  ["reservation:created", `${K}.created`],
  ["reservation:cancelled", `${K}.cancelled`],
  ["reservation:no_show", `${K}.noShow`],
  ["reservation:updated", `${K}.updated`],
  ["reservation:moved", `${K}.moved`],
  ["reservation:moved", `${K}.movedTo`],
  ["reservation:status_changed", `${K}.status`],
  ["reservation:status_changed", `${K}.statusChanged`],
  ["reservation:deposit_transition", `${K}.deposit`],
  ["reservation:deposit_transition", `${K}.depositUpdated`],
  ["reservation:transition_rejected", `${K}.refused`],
  ["signal:arrived", `${K}.arrived`],
  ["signal:running-late", `${K}.runningLate`],
  ["signal:running-late", `${K}.runningLateBy`],
  ...codesFor("reservation", RESERVATION_STATUS_KEYS),
  ...codesFor("deposit", DEPOSIT_STATUS_KEYS),
  ...codesFor("table", TABLE_STATUS_KEYS),
  ["change:config_saved", `${CHANGE}.summary.configSaved`],
  ["change:regular_week_changed", `${CHANGE}.summary.regularWeekChanged`],
  ["change:tonight_pause_online", `${CHANGE}.summary.tonightPauseOnline`],
  ["change:tonight_close_early", `${CHANGE}.summary.tonightCloseEarly`],
  ["change:tonight_stop_window", `${CHANGE}.summary.tonightStopWindow`],
  ["change:tonight_ended", `${CHANGE}.summary.tonightEnded`],
  ["change:tonight_block_tables", `${CHANGE}.summary.tonightBlockTables`],
  ["change:tonight_pacing", `${CHANGE}.summary.tonightPacing`],
  ["change:section_closure_materialised", `${CHANGE}.summary.sectionClosureMaterialised`],
  ["change:reverted", `${CHANGE}.summary.reverted`],
  ["change:closure_saved", `${CHANGE}.entry.closed`],
  ["change:close_early_saved", `${CHANGE}.entry.closedEarly`],
  ["change:closure_reopened", `${CHANGE}.entry.reopened`],
  // Rows saved before changes had codes are worded from their kind.
  ["availability:closure", `${CHANGE}.entry.closed`],
  ["availability:reopen", `${CHANGE}.entry.reopened`],
  // `ActivityPage` shows these on an entry with no actor name.
  ["actor:staff", "activity.actors.staff"],
  ["actor:guest", "activity.actors.guest"],
  ["actor:system", "activity.actors.system"],
] as const;

/** Fills no placeholder: what stands in one is on some entries only. `count` picks the plural. */
const BLANKS = {
  count: 2,
  replace: Object.fromEntries(
    [
      ..."from to minutes table when outcome summary days".split(" "),
      ..."added changed removed count".split(" "),
    ].map((name) => [name, ""])
  ),
};

/** What the API should also match for a search: the entries whose words on this page hold it. */
export function activitySearchCodes(typed: string, t: TFunction): string {
  const wanted = searchText(typed.trim());
  if (!wanted) return "";
  const codes = SHOWN_TEXTS.filter(([, key]) => searchText(t(key, BLANKS)).includes(wanted));
  return [...new Set(codes.map(([code]) => code))].join(",");
}
