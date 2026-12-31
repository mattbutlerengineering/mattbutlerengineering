import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTE_LABEL_KEYS } from "../components/DashboardLayout.js";
import { buildNavSections } from "../nav-sections.js";
import enUS from "../i18n/catalogs/en-US.json" with { type: "json" };
import enGB from "../i18n/catalogs/en-GB.json" with { type: "json" };
import esMX from "../i18n/catalogs/es-MX.json" with { type: "json" };
import frCA from "../i18n/catalogs/fr-CA.json" with { type: "json" };

/**
 * ADR-088: a destination has one name. The sidebar or rail item, the breadcrumb and the page
 * title read the same in every catalog, and a record route names its record in the crumb.
 * `KNOWN_MISMATCHES` is debt: entries only shrink.
 */
type Names = { readonly nav?: string; readonly crumb?: string; readonly title: string };

const same = (nav: string, crumb: string, title: string): Names => ({ nav, crumb, title });
const top = (nav: string, route: string, title: string) =>
  same(`nav.items.${nav}`, `layout.routes.${route}`, title);
const rail = (key: string, title: string) => same(key, key, title);

const PAGES: Readonly<Record<string, Names>> = {
  // Its crumb is the root "Home" of every trail (ADR-048 rule 1), so only two names compare.
  dashboard: { nav: "nav.items.dashboard", title: "home.title" },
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
  // The trail's last crumb on the hub is Overview, not the route's own label (DashboardLayout).
  availability: same(
    "nav.items.availability",
    "availabilityHub.rail.overview",
    "availability.title"
  ),
  "booking-rules": rail("availabilityHub.routes.bookingRules", "availability.bookingRules.title"),
  history: rail("availabilityHub.routes.history", "availability.history.title"),
  calendar: rail("availabilityHub.routes.calendar", "availabilityHub.routes.calendar"),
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
  "availability",
  "explain/walk",
  "floor-plans",
  "group",
  "help/availability",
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

/** The file that draws each route's title, so a changed title key fails here. */
const PAGE_FILES: Readonly<Record<string, string>> = {
  dashboard: "HomePage",
  group: "GroupCommandCenterPage",
  activity: "ActivityPage",
  reservations: "ReservationsPage",
  guests: "GuestsPage",
  host: "HostStandPage",
  waitlist: "WaitlistPage",
  events: "EventsPage",
  briefing: "BriefingPage",
  night: "NightSummaryPage",
  timeline: "TimelinePage",
  menus: "MenusPage",
  "booking-widget": "BookingWidgetDemoPage",
  chat: "ChatPage",
  profile: "ProfilePage",
  settings: "SettingsPage",
  terminology: "TerminologyPage",
  admin: "AdminPage",
  availability: "AvailabilityHubPage",
  "booking-rules": "../components/availability/BookingRulesPage",
  history: "../components/availability/AvailabilityHistoryPage",
  calendar: "AvailabilityPage",
  schedules: "AvailabilitySchedulesPage",
  exceptions: "AvailabilityExceptionsPage",
  blocks: "AvailabilityBlocksPage",
  "floor-plans": "FloorPlansPage",
  explain: "AvailabilityExplainPage",
  "explain/walk": "AvailabilityWalkPage",
  "help/availability": "AvailabilityGuidePage",
};

const RECORD_PAGES: Readonly<Record<string, string>> = {
  "events/:id": "EventRequestDetailPage.tsx",
  "menus/:menuId": "MenusPage.tsx",
  "floor-plans/:id": "FloorPlanEditorPage.tsx",
};

/** Every catalog key a `PageHeader` in this source gives as its title. */
const headerTitles = (source: string): string[] =>
  [
    ...source.matchAll(/<PageHeader(?:\s+\w+=(?:"[^"]*"|\{[^{}]*\}))*?\s+title=\{([^}]*)\}/g),
  ].flatMap((header) => [...header[1]!.matchAll(/\bt\("([\w.]+)"/g)].map((key) => key[1]!));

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

  it("compares the keys the crumb, sidebar and page really use", () => {
    const crumbs = ROUTE_LABEL_KEYS as Readonly<Record<string, string>>;
    const nav = buildNavSections(
      { status: "operational", completedSteps: [] } as never,
      true,
      ((key: string) => key) as never,
      { events: { newCount: 0 } }
    ).flatMap((section) => section.items);
    const layout = readFileSync(resolve(__dirname, "../components/DashboardLayout.tsx"), "utf8");
    const hubCrumb = /segments\[0\] === "availability"\)\s*return t\("([\w.]+)"\)/.exec(
      layout
    )?.[1];
    for (const [path, names] of Object.entries(PAGES)) {
      if (names.crumb) {
        const segment = path.split("/")[0]!;
        const used = crumbs[`availability/${path}`] ?? crumbs[path] ?? crumbs.availability;
        const key =
          path === "help/availability"
            ? crumbs.availability
            : path === "availability"
              ? hubCrumb
              : used;
        expect(key, segment).toBe(names.crumb);
      }
      if (names.nav?.startsWith("nav.items.")) {
        const target = nav.find((item) => item.label === names.nav)?.action;
        expect(target, path).toEqual({ type: "route", path: `/${path}` });
      }
      const source = readFileSync(resolve(__dirname, `${PAGE_FILES[path]}.tsx`), "utf8");
      expect(headerTitles(source), path).toContain(names.title);
    }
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

  it("names the record in a record route's crumb", () => {
    const records = dashboardRoutes.filter((p) => p.includes("/:") && !REDIRECTS.has(p));
    expect(records.filter((p) => !(p in RECORD_PAGES))).toEqual([]);
    const unnamed = records.filter(
      (p) =>
        !/^\s*useRecordCrumb\(/m.test(readFileSync(resolve(__dirname, RECORD_PAGES[p]!), "utf8"))
    );
    expect(unnamed).toEqual([]);
  });
});
