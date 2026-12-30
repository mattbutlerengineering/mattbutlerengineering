/**
 * Navigation sections data — single source of truth for dashboard sidebar.
 *
 * Each section groups related pages. Items without a section label
 * are top-level navigation (no collapsible header).
 *
 * Labels are resolved through the caller's `t` (default: the dashboard's
 * runtime) so the sidebar and command palette follow the active locale.
 */

import type { TFunction } from "i18next";
import { availabilityPath } from "./components/availability/availability-address.js";
import { defaultT } from "./i18n/default-t.js";
import type { NavAction } from "./nav-actions.js";
import type { VenueReadiness } from "./hooks/useVenueReadiness.js";
import type { ResourceId } from "./resource-identity/registry.js";
import { resourceForAddress } from "./resource-identity/resource-for-path.js";

export interface NavItem {
  id: string;
  label: string;
  action: NavAction;
  /** Short status text after the label, e.g. the pre-launch progress count */
  badge?: string;
  /** The resource this item's route is about; absent for a utility item (no chip, no tint). */
  resource?: ResourceId;
}

export interface NavSection {
  /**
   * Locale-independent identity (collapse state is persisted under it, so a
   * language switch doesn't reset it). Falls back to `label` when absent.
   */
  id?: string;
  label?: string;
  items: NavItem[];
  /** "end" sits the group at the bottom of the sidebar: utility groups, not venue work. */
  placement?: "end";
}

/** Section ids — the en-US labels, which is what collapse state was first persisted under. */
export const ACCOUNT_SECTION_ID = "Account";
const TONIGHT_SECTION_ID = "Tonight";
const INSIGHTS_SECTION_ID = "Guests & insights";

/**
 * One Availability item in both readiness states: same id, destination and label, so the rail
 * nests under it either way. The Availability map it once sat beside is retired (#10032).
 */
const AVAILABILITY_ITEM_ID = "availability";
const AVAILABILITY_PATH = availabilityPath({ view: "hub" });
/** Launch steps counted in the pre-launch badge: venue basics, regular week, floor plan. */
const SETUP_STEP_COUNT = 3;

/* ── Account ────────────────────────────────── */

function buildAccount(t: TFunction): NavSection {
  return {
    id: ACCOUNT_SECTION_ID,
    label: t("nav.sections.account"),
    placement: "end",
    items: [
      { id: "profile", label: t("nav.items.profile"), action: { type: "route", path: "/profile" } },
      {
        id: "settings",
        label: t("nav.items.settings"),
        action: { type: "route", path: "/settings" },
      },
      {
        id: "terminology",
        label: t("nav.items.terminology"),
        action: { type: "route", path: "/terminology" },
      },
    ],
  };
}

/* ── Admin ──────────────────────────────────── */

function buildAdmin(t: TFunction): NavSection {
  return {
    id: "Admin",
    label: t("nav.sections.admin"),
    placement: "end",
    items: [
      { id: "admin", label: t("nav.items.users"), action: { type: "route", path: "/admin" } },
    ],
  };
}

/* ── Setup nav sections ─────────────────────── */

function buildSetupSections(
  readiness: VenueReadiness,
  isAdmin: boolean,
  t: TFunction
): readonly NavSection[] {
  const setupSection: NavSection = {
    id: "Get Started",
    label: t("nav.sections.getStarted"),
    items: [
      {
        id: AVAILABILITY_ITEM_ID,
        label: t("nav.items.availability"),
        action: { type: "route", path: AVAILABILITY_PATH },
        badge: t("setup.hub.strip.count", {
          done: readiness.completedSteps.length,
          total: SETUP_STEP_COUNT,
        }),
      },
    ],
  };

  const account = buildAccount(t);
  const chat: NavSection = { items: [chatItem(t)] };
  return isAdmin ? [setupSection, chat, account, buildAdmin(t)] : [setupSection, chat, account];
}

/** The chat page. It helps with every section, so it sits with Home rather than in one of them. */
function chatItem(t: TFunction): NavItem {
  return { id: "chat", label: t("nav.items.chat"), action: { type: "route", path: "/chat" } };
}

/* ── Operational nav sections ───────────────── */

export interface NavSectionsOptions {
  /** Present only for a caller who may read event requests (Manager); `newCount` drives the badge. */
  events?: { newCount: number };
}

/** The Big Table owner inbox entry; its badge is the number of requests awaiting a response. */
function eventsItem(newCount: number, t: TFunction): NavItem {
  return {
    id: "events",
    label: t("nav.items.events"),
    action: { type: "route", path: "/events" },
    ...(newCount > 0 && { badge: t("events.nav.new", { count: newCount }) }),
  };
}

function buildOperationalSections(
  isAdmin: boolean,
  t: TFunction,
  options: NavSectionsOptions
): readonly NavSection[] {
  const route = (id: string, label: string, path: string): NavItem => ({
    id,
    label,
    action: { type: "route", path },
  });

  const HOME: NavSection = {
    items: [route("home", t("nav.items.dashboard"), "/dashboard"), chatItem(t)],
  };

  const TONIGHT: NavSection = {
    id: TONIGHT_SECTION_ID,
    label: t("nav.sections.tonight"),
    items: [
      route("briefing", t("nav.items.tonightsService"), "/briefing"),
      route("timeline", t("nav.items.timeline"), "/timeline"),
      route("reservations", t("nav.items.reservations"), "/reservations"),
      route("waitlist", t("nav.items.waitlist"), "/waitlist"),
      route("host", t("nav.items.hostStand"), "/host"),
    ],
  };

  const INSIGHTS: NavSection = {
    id: INSIGHTS_SECTION_ID,
    label: t("nav.sections.guestsInsights"),
    items: [
      route("guests", t("nav.items.guests"), "/guests"),
      route("night", t("nav.items.night"), "/night"),
      route("activity", t("nav.items.activity"), "/activity"),
    ],
  };

  const MANAGE: NavSection = {
    id: "Manage",
    label: t("nav.sections.manage"),
    items: [
      route(AVAILABILITY_ITEM_ID, t("nav.items.availability"), AVAILABILITY_PATH),
      route("menus", t("nav.items.menus"), "/menus"),
      route("booking-widget", t("nav.items.bookingWidget"), "/booking-widget"),
      ...(options.events ? [eventsItem(options.events.newCount, t)] : []),
    ],
  };

  const account = buildAccount(t);
  return isAdmin
    ? [HOME, TONIGHT, INSIGHTS, MANAGE, account, buildAdmin(t)]
    : [HOME, TONIGHT, INSIGHTS, MANAGE, account];
}

/* ── Public API ─────────────────────────────── */

/** Names each item's resource from its route, so nav never restates the mapping. */
function withResources(sections: readonly NavSection[]): readonly NavSection[] {
  return sections.map((section) => ({
    ...section,
    items: section.items.map((item) => {
      const resource = item.action.type === "route" ? resourceForAddress(item.action.path) : null;
      return resource ? { ...item, resource } : item;
    }),
  }));
}

export function buildNavSections(
  readiness: VenueReadiness,
  isAdmin: boolean,
  t: TFunction = defaultT,
  options: NavSectionsOptions = {}
): readonly NavSection[] {
  return withResources(
    readiness.status !== "operational"
      ? buildSetupSections(readiness, isAdmin, t)
      : buildOperationalSections(isAdmin, t, options)
  );
}

/**
 * The label of the sidebar section that owns the route whose first path segment is `segment`,
 * so a breadcrumb can name it. Undefined for a route the sidebar doesn't list and for the
 * unlabeled Home group.
 */
export function sectionLabelForSegment(
  sections: readonly NavSection[],
  segment: string
): string | undefined {
  for (const section of sections) {
    if (!section.label) continue;
    const owns = section.items.some(
      (item) =>
        item.action.type === "route" && item.action.path.split("/").filter(Boolean)[0] === segment
    );
    if (owns) return section.label;
  }
  return undefined;
}
