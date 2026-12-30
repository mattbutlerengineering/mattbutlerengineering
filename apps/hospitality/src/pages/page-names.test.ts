import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import enUS from "../i18n/catalogs/en-US.json" with { type: "json" };
import enGB from "../i18n/catalogs/en-GB.json" with { type: "json" };
import esMX from "../i18n/catalogs/es-MX.json" with { type: "json" };
import frCA from "../i18n/catalogs/fr-CA.json" with { type: "json" };

/**
 * ADR-088: a destination has one name. The sidebar or rail item, the breadcrumb and the page
 * title read the same in every catalog, and a record route names its record in the crumb.
 * `KNOWN_MISMATCHES` and `UNNAMED_RECORDS` are debt: entries only shrink.
 */
type Names = { readonly nav?: string; readonly crumb: string; readonly title: string };

const same = (nav: string, crumb: string, title: string): Names => ({ nav, crumb, title });
const top = (nav: string, route: string, title: string) =>
  same(`nav.items.${nav}`, `layout.routes.${route}`, title);
const rail = (key: string, title: string) => same(key, key, title);

const PAGES: Readonly<Record<string, Names>> = {
  dashboard: same("nav.items.dashboard", "layout.home", "home.title"),
  group: { crumb: "layout.routes.group", title: "groupCommandCenter.title" },
  activity: top("activity", "activity", "activity.title"),
  reservations: top("reservations", "reservations", "reservations.title"),
  guests: top("guests", "guests", "guests.title"),
  host: top("hostStand", "host", "hostStand.title"),
  waitlist: top("waitlist", "waitlist", "waitlist.title"),
  events: top("events", "events", "events.title"),
  briefing: top("tonightsService", "briefing", "briefing.title"),
  night: top("night", "night", "night.title"),
  timeline: top("timeline", "timeline", "timeline.page.title"),
  menus: top("menus", "menus", "menus.title"),
  "booking-widget": top("bookingWidget", "bookingWidget", "widgetDemo.title"),
  chat: top("chat", "chat", "chat.title"),
  profile: top("profile", "profile", "profile.title"),
  settings: top("settings", "settings", "settings.title"),
  terminology: top("terminology", "terminology", "terminology.title"),
  admin: top("users", "admin", "admin.title"),
  availability: top("availability", "availability", "availability.title"),
  "booking-rules": rail("availabilityHub.routes.bookingRules", "availability.bookingRules.title"),
  history: rail("availabilityHub.routes.history", "availability.history.title"),
  calendar: rail("availabilityHub.routes.calendar", "availability.title"),
  schedules: rail("availabilityV2.routes.schedules", "availabilityV2.routes.schedules"),
  exceptions: rail("availabilityV2.routes.exceptions", "availabilityV2.routes.exceptions"),
  blocks: rail("availabilityV2.routes.blocks", "availabilityV2.routes.blocks"),
  "floor-plans": rail("availabilityHub.rail.groups.sit", "floorPlan.list.title"),
  explain: same(
    "availabilityExplain.title",
    "availabilityHub.routes.explain",
    "availabilityExplain.title"
  ),
  "explain/walk": {
    crumb: "availabilityHub.routes.explainWalk",
    title: "availabilityWalk.title",
  },
  "help/availability": same(
    "availabilityHub.guide.title",
    "layout.routes.availability",
    "availabilityHub.guide.title"
  ),
};

const KNOWN_MISMATCHES = [
  "admin",
  "calendar",
  "dashboard",
  "explain/walk",
  "floor-plans",
  "group",
  "help/availability",
  "timeline",
  "waitlist",
];

/** Routes that only redirect, so they show no page. */
const REDIRECTS = new Set([
  "hours",
  "seasonal",
  "seasonal/new",
  "seasonal/compare",
  "seasonal/:scheduleId",
  "special-dates",
  "closures",
  "map",
  "setup",
  "setup/hours",
  "*",
]);

const RECORD_PAGES: Readonly<Record<string, string>> = {
  "events/:id": "EventRequestDetailPage.tsx",
  "menus/:menuId": "MenusPage.tsx",
  "floor-plans/:id": "FloorPlanEditorPage.tsx",
};

const UNNAMED_RECORDS = ["events/:id", "floor-plans/:id", "menus/:menuId"];

const read = (catalog: object, key: string): string | undefined => {
  const value = key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalog
    );
  return typeof value === "string" ? value : undefined;
};

/** en-GB holds only the keys that differ from en-US, so it falls back to it. */
const CATALOGS: ReadonlyArray<(key: string) => string | undefined> = [
  (key) => read(enUS, key),
  (key) => read(enGB, key) ?? read(enUS, key),
  (key) => read(esMX, key),
  (key) => read(frCA, key),
];

const main = readFileSync(resolve(__dirname, "../main.tsx"), "utf8");
const dashboardRoutes = [
  ...new Set(
    [...main.slice(main.indexOf("<DashboardLayout />")).matchAll(/path: "([^"]+)"/g)].map(
      (m) => m[1]!
    )
  ),
];

describe("ADR-088 one name per destination", () => {
  it("lists a name for every dashboard page route", () => {
    const unlisted = dashboardRoutes.filter(
      (path) => !REDIRECTS.has(path) && !path.includes("/:") && !(path in PAGES)
    );
    expect(unlisted).toEqual([]);
  });

  it("names each destination the same way, apart from the known mismatches", () => {
    const mismatched = Object.entries(PAGES)
      .filter(([, { nav, crumb, title }]) =>
        CATALOGS.some((lookup) => {
          const names = [nav, crumb, title].filter((k): k is string => k !== undefined).map(lookup);
          return names.includes(undefined) || new Set(names).size > 1;
        })
      )
      .map(([path]) => path);
    expect(mismatched.sort()).toEqual(KNOWN_MISMATCHES);
  });

  it("names the record in a record route's crumb, apart from the known debt", () => {
    const records = dashboardRoutes.filter((p) => p.includes("/:") && !REDIRECTS.has(p));
    expect(records.filter((p) => !(p in RECORD_PAGES))).toEqual([]);
    const unnamed = records.filter(
      (p) => !readFileSync(resolve(__dirname, RECORD_PAGES[p]!), "utf8").includes("useRecordCrumb(")
    );
    expect(unnamed.sort()).toEqual(UNNAMED_RECORDS);
  });
});
