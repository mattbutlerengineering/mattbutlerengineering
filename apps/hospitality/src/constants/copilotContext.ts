import { createElement, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type {
  ActionDescription,
  DomainContext,
  PendingAction,
  ProposalImpact,
  Starter,
} from "@mattbutlerengineering/rialto";
import { useLocation } from "react-router";
import { useVenue } from "../contexts/VenueContext.js";
import { useChatFocus } from "../hooks/useChatFocus.js";
import {
  chatPageContext,
  chatSuggestionKeys,
  chatWelcomeKeys,
  type ChatFocus,
  type ChatSuggestionKey,
} from "./chatPageContext.js";
import { useTables } from "../hooks/useTables.js";
import { usePreServiceNudges } from "../hooks/usePreServiceNudges.js";
import { useWaitlist } from "../hooks/useWaitlist.js";
import { useReservations } from "../hooks/useReservations.js";
import { useStaffTonight } from "../hooks/useStaffTonight.js";
import { ResourceChip } from "../resource-identity/ResourceChip.js";
import type { StickerId } from "../resource-identity/registry.js";
import { formatCalendarDate, formatLocalTime, resolveTimeZone } from "../utils/format.js";
import { venueDate } from "../utils/service-day.js";

/**
 * Hardcoded domain context for the hospitality app's Gen Copilot.
 * Describes the app's core data schemas so the AI model can generate
 * appropriate UI components referencing real field names.
 */
export const HOSPITALITY_DOMAIN_CONTEXT: DomainContext = {
  schemas: [
    {
      name: "Reservation",
      description: "A dining reservation linked to a table and guest.",
      fields:
        "id, guestName, tableId, partySize, date, time, status (pending|confirmed|cancelled|seated|completed), notes",
    },
    {
      name: "FloorPlan",
      description: "A restaurant floor layout with named zones and table positions.",
      fields:
        "id, name, tables (id, label, x, y, width, height, capacity, shape, zoneId), zones (id, name, color)",
    },
    {
      name: "Guest",
      description: "A guest profile with visit history and preferences.",
      fields: "id, name, email, phone, visitCount, lastVisit, preferences, notes",
    },
  ],
};

interface ChatVenue {
  readonly id: string;
  readonly ianaTimezone: string;
}

/**
 * The fields the chat merges into every agent request: the selected venue (the
 * server pins every tool to it) and its time zone (so "tonight" is the venue's
 * tonight). A zone the runtime rejects is dropped rather than sent, because the
 * server answers an unknown zone with a 400 for the whole message. The dashboard
 * locale goes too, so reservation times come back formatted in it (#10989).
 */
export function chatRequestContext(
  venue: ChatVenue | null | undefined,
  locale?: string
): Record<string, string> {
  const withLocale: Record<string, string> = locale ? { locale } : {};
  if (!venue) return withLocale;
  const timeZone = resolveTimeZone(venue.ianaTimezone);
  return timeZone
    ? { venueId: venue.id, timeZone, ...withLocale }
    : { venueId: venue.id, ...withLocale };
}

const FOCUS_LABEL_KEYS = {
  reservation: "chat.context.focus.reservation",
  floorPlan: "chat.context.focus.floorPlan",
  menu: "chat.context.focus.menu",
  table: "chat.context.focus.table",
  waitlistEntry: "chat.context.focus.waitlistEntry",
} as const satisfies Record<ChatFocus["kind"], string>;

const PAGE_CONTEXT_LABEL_KEYS = {
  host: "chat.context.pages.host",
  timeline: "layout.routes.timeline",
  dashboard: "layout.routes.dashboard",
  reservations: "layout.routes.reservations",
  guests: "layout.routes.guests",
  waitlist: "layout.routes.waitlist",
  briefing: "layout.routes.briefing",
  night: "layout.routes.night",
  "floor-plans": "layout.routes.floorPlan",
  availability: "layout.routes.availability",
  menus: "layout.routes.menus",
  "booking-widget": "layout.routes.bookingWidget",
  settings: "layout.routes.settings",
} as const;

type PageContextKey = keyof typeof PAGE_CONTEXT_LABEL_KEYS;

function isPageContextKey(value: string): value is PageContextKey {
  return Object.hasOwn(PAGE_CONTEXT_LABEL_KEYS, value);
}

function wireFocus(
  focus: ChatFocus | undefined
): { kind: ChatFocus["kind"]; id: string } | undefined {
  return focus ? { kind: focus.kind, id: focus.id } : undefined;
}

export interface ChatScreenContextResult {
  readonly baseContext: Readonly<Record<string, string>>;
  readonly contextLabel: string | undefined;
  readonly screenContext: Readonly<Record<string, unknown>> | undefined;
}

/** Splits always-sent venue context from toggleable screen context + ContextChip label (#12944). */
export function useChatScreenContext(): ChatScreenContextResult {
  const { selectedVenue } = useVenue();
  const { t, i18n } = useTranslation();
  const { pathname, search } = useLocation();
  const published = useChatFocus();

  return useMemo(() => {
    const baseContext = chatRequestContext(selectedVenue, i18n.language);
    const pageCtx = chatPageContext(pathname, search);
    const effectiveFocus = published ?? pageCtx.focus;
    const wire = wireFocus(effectiveFocus);
    const screenContext = pageCtx.page
      ? {
          page: pageCtx.page,
          ...(wire ? { focus: wire } : {}),
          ...(pageCtx.focusDate ? { focusDate: pageCtx.focusDate } : {}),
        }
      : undefined;

    if (!pageCtx.page) {
      return { baseContext, contextLabel: undefined, screenContext: undefined };
    }

    const pageTitle = isPageContextKey(pageCtx.page)
      ? t(PAGE_CONTEXT_LABEL_KEYS[pageCtx.page])
      : pageCtx.page;
    const detail = effectiveFocus
      ? (effectiveFocus.label ??
        t(FOCUS_LABEL_KEYS[effectiveFocus.kind], { id: effectiveFocus.id }))
      : pageCtx.focusDate;
    const contextLabel = detail ? `${pageTitle} · ${detail}` : pageTitle;
    return { baseContext, contextLabel, screenContext };
  }, [selectedVenue, t, i18n.language, pathname, search, published]);
}

/** The venue fields plus the page the chat is open on and the record it shows (#7924). */
export function useChatRequestContext(): Readonly<Record<string, unknown>> {
  const { baseContext, screenContext } = useChatScreenContext();
  return useMemo(
    () => (screenContext ? { ...baseContext, ...screenContext } : baseContext),
    [baseContext, screenContext]
  );
}

/** Contextual welcome copy for the current page, falling back to the general hospitality welcome. */
export function useChatWelcome(): { readonly title: string; readonly description: string } {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  const { page } = chatPageContext(pathname, search);
  return useMemo(() => {
    const keys = chatWelcomeKeys(page);
    return {
      title: t(keys.title),
      description: t(keys.description),
    };
  }, [t, page]);
}

export interface ChatStarterSignals {
  readonly reservationCount?: number;
  readonly coversCount?: number;
  readonly activeTableCount?: number;
  readonly totalSeats?: number;
  readonly waitlistCount?: number;
  readonly vipArrivalsCount?: number;
  readonly eightySixedCount?: number;
  readonly overbookingCount?: number;
}

type SuggestionSuffix = ChatSuggestionKey extends `chat.suggestions.${infer S}` ? S : never;

const STARTER_RESOURCES: Readonly<Record<SuggestionSuffix, StickerId>> = {
  tonight: "reservation",
  openTables: "table",
  availability: "availability",
  walkIn: "walkIn",
  tonightChanges: "availability",
  stopOnline: "bookingWidget",
  waitlistNext: "waitlist",
  hostMoves: "table",
  timelineGaps: "timeline",
  reservationsUpcoming: "reservation",
  reservationsDeposits: "deposit",
  guestsVips: "guest",
  guestsLapsing: "guest",
  guestsNotes: "guest",
  menusSoldOut: "menus",
  menusMarkSoldOut: "menus",
  menusList: "menus",
  menusUpdatePrice: "menus",
  floorPlansActive: "floorPlan",
  floorPlansCapacity: "floorPlan",
  briefingOverview: "briefing",
};

function suffixOf(key: ChatSuggestionKey): SuggestionSuffix {
  return key.slice("chat.suggestions.".length) as SuggestionSuffix;
}

function buildStarterDescription(
  suffix: SuggestionSuffix,
  signals: ChatStarterSignals,
  t: (key: string, opts?: Record<string, unknown>) => string
): string {
  switch (suffix) {
    case "tonight":
    case "briefingOverview":
      if (signals.coversCount !== undefined && signals.reservationCount !== undefined) {
        return t("chat.starterLive.tonight", {
          covers: signals.coversCount,
          count: signals.reservationCount,
        });
      }
      break;
    case "waitlistNext":
      if (signals.waitlistCount !== undefined) {
        return t("chat.starterLive.waitlist", { count: signals.waitlistCount });
      }
      break;
    case "guestsVips":
      if (signals.vipArrivalsCount !== undefined) {
        return t("chat.starterLive.vips", { count: signals.vipArrivalsCount });
      }
      break;
    case "openTables":
    case "floorPlansCapacity":
      if (signals.activeTableCount !== undefined && signals.totalSeats !== undefined) {
        return t("chat.starterLive.tables", {
          tables: signals.activeTableCount,
          seats: signals.totalSeats,
        });
      }
      break;
    case "menusSoldOut":
      if (signals.eightySixedCount !== undefined) {
        return t("chat.starterLive.eightySixed", { count: signals.eightySixedCount });
      }
      break;
    case "timelineGaps":
    case "hostMoves":
      if (signals.overbookingCount !== undefined && signals.overbookingCount > 0) {
        return t("chat.starterLive.overbooking", { count: signals.overbookingCount });
      }
      break;
    default:
      break;
  }
  return t(`chat.starterDescriptions.${suffix}`);
}

/** Pure builder turning page suggestion keys + live venue signals into `Starter` cards. */
export function buildChatStarters(
  keys: readonly ChatSuggestionKey[],
  signals: ChatStarterSignals,
  t: (key: string, opts?: Record<string, unknown>) => string
): readonly Starter[] {
  return keys.map((key) => {
    const suffix = suffixOf(key);
    const resource = STARTER_RESOURCES[suffix];
    return {
      icon: createElement(ResourceChip, { resource, size: 20 }),
      label: t(`chat.starterLabels.${suffix}`),
      description: buildStarterDescription(suffix, signals, t),
      prompt: t(key),
    };
  });
}

/**
 * Starter cards for an empty chat: structured `PromptStarters` with ADR-071 resource icons and
 * live venue telemetry descriptions (VIP arrivals, waitlist queue, pre-service nudges, covers,
 * tables) falling back cleanly to static copy when data is unavailable.
 */
export function useChatSuggestions(): readonly Starter[] {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { selectedVenue } = useVenue();
  const venueId = selectedVenue?.id ?? "";
  const enabled = Boolean(venueId);
  // The running service day, which after midnight is still the one that opened; the venue's date
  // stands in until its hours load.
  const { serviceDate } = useStaffTonight(venueId);
  const calendarDate = useMemo(
    () => venueDate(new Date(), selectedVenue?.ianaTimezone),
    [selectedVenue?.ianaTimezone]
  );
  const today = serviceDate ?? calendarDate;

  const { data: nudgesData } = usePreServiceNudges({ venueId, enabled });
  const { data: waitlist } = useWaitlist({ venueId, enabled });
  const { data: reservations } = useReservations({ venueId, date: today, enabled });
  const { data: tables } = useTables({ venueId, enabled });

  const { page } = chatPageContext(pathname, "");

  return useMemo(() => {
    const activeReservations = reservations?.filter(
      (r) => r.status !== "CANCELLED" && r.status !== "NO_SHOW"
    );
    const activeTables = tables?.filter((table) => table.isActive);
    const waitlistCount = waitlist?.filter(
      (entry) => entry.status === "waiting" || entry.status === "notified"
    ).length;
    const findNudgeCount = (signal: "vip_arrivals" | "eighty_sixed_items" | "overbooking") =>
      nudgesData?.nudges.find((n) => n.signal === signal)?.count;

    const signals: ChatStarterSignals = {
      reservationCount: activeReservations?.length,
      coversCount: activeReservations?.reduce((sum, r) => sum + r.partySize, 0),
      activeTableCount: activeTables?.length,
      totalSeats: activeTables?.reduce((sum, table) => sum + table.capacity, 0),
      waitlistCount,
      vipArrivalsCount: findNudgeCount("vip_arrivals"),
      eightySixedCount: findNudgeCount("eighty_sixed_items"),
      overbookingCount: findNudgeCount("overbooking"),
    };

    return buildChatStarters(
      chatSuggestionKeys(page),
      signals,
      t as (key: string, opts?: Record<string, unknown>) => string
    );
  }, [t, page, reservations, tables, waitlist, nudgesData]);
}

const ACTION_TITLES = [
  "create_reservation",
  "modify_reservation",
  "cancel_reservation",
  "seat_walk_in",
  "update_table_status",
  "change_tonight_availability",
  "end_tonight_change",
  "undo_availability_change",
  "close_dates",
  "set_special_hours",
  "reopen_closure",
  "close_repeating_days",
  "set_regular_hours",
  "pause_online_booking",
  "resume_online_booking",
  "pause_tables",
  "resume_tables",
  "update_venue_settings",
  "update_venue_profile",
  "add_guest",
  "update_guest",
  "add_guest_note",
  "send_win_back",
  "send_recovery_reply",
  "add_to_waitlist",
  "notify_waitlist_party",
  "seat_waitlist_party",
  "remove_from_waitlist",
  "set_menu_item_availability",
  "update_menu_item",
  "create_menu",
  "reorder_menu_sections",
  "reorder_menu_items",
  "activate_floor_plan",
  "seat_reservation",
  "mark_no_show",
  "approve_autopilot_move",
] as const;

const ACTION_FIELDS = [
  "guestName",
  "partySize",
  "date",
  "startTime",
  "endTime",
  "tableId",
  "table",
  "status",
  "notes",
  "reservationId",
  "change",
  "closeAt",
  "from",
  "to",
  "service",
  "tables",
  "covers",
  "summary",
  "guest",
  "contact",
  "name",
  "phone",
  "email",
  "addTags",
  "removeTags",
  "dietaryRestrictions",
  "text",
  "guestPhone",
  "reason",
  "note",
  "menu",
  "item",
  "section",
  "sections",
  "items",
  "availability",
  "price",
  "description",
  "floorPlan",
  "endDate",
  "opensAt",
  "lastSeating",
  "closesAt",
  "tellCancelledGuests",
  "scope",
  "weekdays",
  "until",
  "message",
  "maxPartySize",
  "defaultReservationDuration",
  "requirePhone",
  "requireEmail",
  "confirmationEmailEnabled",
  "reminderEmailEnabled",
  "type",
  "cuisines",
  "website",
  "party",
  "recoveryCaseId",
  "replyText",
  "refundDeposit",
] as const;

const TABLE_STATUSES = {
  AVAILABLE: "floorPlan.tableStatus.available",
  OCCUPIED: "floorPlan.tableStatus.occupied",
  DIRTY: "floorPlan.tableStatus.dirty",
  READY: "floorPlan.tableStatus.ready",
} as const;

const TONIGHT_CHANGES = {
  pause_online: "chat.actions.tonightChanges.pause_online",
  close_early: "chat.actions.tonightChanges.close_early",
  stop_window: "chat.actions.tonightChanges.stop_window",
  block_tables: "chat.actions.tonightChanges.block_tables",
  pacing: "chat.actions.tonightChanges.pacing",
} as const;

/** The cancel reasons as the timeline's cancel dialog words them. */
const CANCEL_REASONS = {
  guest_cancelled: "timeline.cancel.reasons.guestCancelled",
  no_show: "timeline.cancel.reasons.noShow",
  restaurant_cancelled: "timeline.cancel.reasons.restaurantCancelled",
  other: "timeline.cancel.reasons.other",
} as const;

const MENU_AVAILABILITY = {
  sold_out: "chat.actions.menuAvailability.sold_out",
  available: "chat.actions.menuAvailability.available",
} as const;

const YES_NO = {
  true: "chat.actions.yesNo.yes",
  false: "chat.actions.yesNo.no",
} as const;

/** What a closure or reopen covers, as the confirm bar states it. */
const SCOPES = {
  whole_venue: "chat.actions.scopes.whole_venue",
  service: "chat.actions.scopes.service",
} as const;

/** A closure with no end date is confirmed as this word, not as a date. */
const OPEN_END = { "until reopened": "chat.actions.untilReopened" } as const;

/** A settings or profile value the change removes (null) is confirmed as this word, never "null". */
const CLEARED = "chat.actions.cleared";

const IMPACT_KEYS = {
  sendWinBack: "chat.impact.sendWinBack",
  notifyWaitlist: "chat.impact.notifyWaitlist",
  cancelNotifiesGuests: "chat.impact.cancelNotifiesGuests",
} as const;

type ChatActionKey =
  | `chat.actions.${(typeof ACTION_TITLES)[number]}`
  | (typeof IMPACT_KEYS)[keyof typeof IMPACT_KEYS]
  | (typeof YES_NO)[keyof typeof YES_NO]
  | (typeof SCOPES)[keyof typeof SCOPES]
  | (typeof OPEN_END)[keyof typeof OPEN_END]
  | typeof CLEARED
  | `chat.actions.fields.${(typeof ACTION_FIELDS)[number]}`
  | (typeof TABLE_STATUSES)[keyof typeof TABLE_STATUSES]
  | (typeof TONIGHT_CHANGES)[keyof typeof TONIGHT_CHANGES]
  | (typeof CANCEL_REASONS)[keyof typeof CANCEL_REASONS]
  | (typeof MENU_AVAILABILITY)[keyof typeof MENU_AVAILABILITY];

type Translate = (key: ChatActionKey) => string;

/** The fields whose value is one of a fixed set, worded by a translation key. */
const VALUE_KEYS: Readonly<Record<string, Readonly<Record<string, ChatActionKey>>>> = {
  status: TABLE_STATUSES,
  change: TONIGHT_CHANGES,
  reason: CANCEL_REASONS,
  availability: MENU_AVAILABILITY,
  tellCancelledGuests: YES_NO,
  scope: SCOPES,
  to: OPEN_END,
  until: OPEN_END,
  requirePhone: YES_NO,
  requireEmail: YES_NO,
  confirmationEmailEnabled: YES_NO,
  reminderEmailEnabled: YES_NO,
  refundDeposit: YES_NO,
};

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (value: string): boolean => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const WALL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// `from` and `to` carry a time for a Tonight window and a date for a reopened closure.
const DATE_FIELDS: ReadonlySet<string> = new Set(["date", "endDate", "from", "to", "until"]);
const TIME_FIELDS: ReadonlySet<string> = new Set([
  "startTime",
  "endTime",
  "closeAt",
  "from",
  "to",
  "opensAt",
  "lastSeating",
  "closesAt",
]);

/** Tokens and ids the server checks, not something the Host decides. */
const HIDDEN_FIELDS: ReadonlySet<string> = new Set(["readAs", "moveId"]);

/** A tool's YYYY-MM-DD date or HH:MM wall time as people read it; anything else as sent. */
function formatWhen(key: string, value: string, locale?: string): string {
  if (DATE_FIELDS.has(key) && CALENDAR_DATE.test(value) && isRealDate(value)) {
    return formatCalendarDate(value, { weekday: "long", month: "short", day: "numeric" }, locale);
  }
  if (TIME_FIELDS.has(key) && WALL_TIME.test(value)) return formatLocalTime(value, locale);
  return value;
}

function valueKey(key: string, value: string): ChatActionKey | undefined {
  if (!Object.hasOwn(VALUE_KEYS, key)) return undefined;
  const map = VALUE_KEYS[key]!;
  return Object.hasOwn(map, value) ? map[value] : undefined;
}

/** Returns an external blast-radius callout for tools that notify guests directly (#13632). */
function describeActionImpact(action: PendingAction, t: Translate): ProposalImpact | undefined {
  if (action.toolName === "send_win_back") {
    return { level: "external", label: t(IMPACT_KEYS.sendWinBack) };
  }
  if (action.toolName === "notify_waitlist_party") {
    return { level: "external", label: t(IMPACT_KEYS.notifyWaitlist) };
  }
  if (action.toolName === "cancel_reservation" && action.toolInput.tellCancelledGuests === true) {
    return { level: "external", label: t(IMPACT_KEYS.cancelNotifiesGuests) };
  }
  return undefined;
}

/**
 * How the chat's confirm bar presents a pending write: a translated title and
 * labelled values, with a table id shown as the table's name and dates and times
 * in the user's locale. An id that can't be resolved, or a date or time that isn't
 * in the tool's format, stays visible as sent: what the user confirms must be what
 * executes. A
 * tool or field this map doesn't know shows its raw name rather than a key.
 */
export function describeChatAction(
  action: PendingAction,
  t: Translate,
  tableName: (id: string) => string | undefined,
  locale?: string
): ActionDescription {
  const hasTitle = ACTION_TITLES.includes(action.toolName as (typeof ACTION_TITLES)[number]);
  const impact = describeActionImpact(action, t);
  return {
    title: hasTitle
      ? t(`chat.actions.${action.toolName}` as ChatActionKey)
      : action.toolName.replace(/_/g, " "),
    ...(impact ? { impact } : {}),
    // `readAs` and `moveId` are checked by the server, not decided by the Host: they stay in the
    // input that is sent on confirm, and are not shown.
    details: Object.entries(action.toolInput)
      .filter(([key]) => !HIDDEN_FIELDS.has(key))
      .map(([key, raw]) => {
        const value = Array.isArray(raw) ? raw.join(", ") : String(raw);
        const statusKey = valueKey(key, value);
        const shown =
          key === "tableId"
            ? (tableName(value) ?? value)
            : statusKey
              ? t(statusKey)
              : formatWhen(key, value, locale);
        const hasLabel = ACTION_FIELDS.includes(key as (typeof ACTION_FIELDS)[number]);
        return {
          label: hasLabel ? t(`chat.actions.fields.${key}` as ChatActionKey) : key,
          value: raw === null ? t(CLEARED) : shown,
        };
      }),
  };
}

export function useDescribeChatAction(): (action: PendingAction) => ActionDescription {
  const { t, i18n } = useTranslation();
  const { selectedVenue } = useVenue();
  const { data: tables } = useTables({
    venueId: selectedVenue?.id ?? "",
    enabled: Boolean(selectedVenue),
  });
  return useCallback(
    (action: PendingAction) =>
      describeChatAction(
        action,
        t,
        (id) => tables?.find((table) => table.id === id)?.name,
        i18n.language
      ),
    [t, tables, i18n.language]
  );
}
