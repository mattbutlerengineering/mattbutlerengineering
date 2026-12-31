/**
 * Which resource a dashboard address is about, so the page can take that resource's identity.
 * Pure: it reads the address only (never the rendered rail), so the tint exists before the rail's
 * data loads, and it ignores the viewer's role (a Host-hidden node still resolves).
 *
 * Deepest matching prefix wins, then the nearest ancestor, then `null` (neutral).
 */
import {
  availabilityPath,
  parseAvailabilityEntry,
  readHoursService,
} from "../components/availability/availability-address.js";
import type { ResourceId } from "./registry.js";

type Resolver = ResourceId | ((search: string) => ResourceId | null);

/** Calendar is a view of Availability, except the old tab addresses that name a rule. */
const calendarResource = (search: string): ResourceId => {
  const { tab } = parseAvailabilityEntry(search);
  if (tab === "schedules") return "regularHours";
  if (tab === "special") return "specialDate";
  return "availability";
};

const hoursResource = (search: string): ResourceId =>
  readHoursService({ search }) ? "service" : "regularHours";

/** The path of an Availability view; the address module is the only place that writes one. */
const viewPath = (target: Parameters<typeof availabilityPath>[0]): string =>
  (availabilityPath(target).split("?")[0] ?? "").toLowerCase();

/** Path prefix (lower-case, no trailing slash) to the resource a page under it is about. */
const ROUTES: readonly (readonly [string, Resolver])[] = [
  ["/reservations", "reservation"],
  ["/waitlist", "waitlist"],
  ["/guests", "guest"],
  ["/booking-widget", "bookingWidget"],
  ["/floor-plans", "floorPlan"],
  [viewPath({ view: "hub" }), "availability"],
  [viewPath({ view: "schedules" }), "regularHours"],
  [viewPath({ view: "exceptions" }), "specialDate"],
  [viewPath({ view: "blocks" }), "closure"],
  [viewPath({ view: "hours" }), hoursResource],
  [viewPath({ view: "seasonal" }), "seasonalHours"],
  [viewPath({ view: "specialDates" }), "specialDate"],
  [viewPath({ view: "closures" }), "closure"],
  [viewPath({ view: "bookingRules" }), "bookingRules"],
  [viewPath({ view: "floorPlans" }), "floorPlan"],
  [viewPath({ view: "calendar" }), calendarResource],
  // The staff guide lives outside the Availability layout; it is still about Availability.
  ["/help/availability", "availability"],
];

/**
 * Routes that deliberately name no resource: they show several resources or none, or are guest
 * surfaces. `route coverage` in the test fails when a route is in neither this list nor the table.
 */
export const NEUTRAL_ROUTES: readonly string[] = [
  "/briefing",
  "/group",
  "/activity",
  "/host",
  "/events",
  "/night",
  "/timeline",
  "/dashboard",
  "/menus",
  "/chat",
  "/profile",
  "/settings",
  "/terminology",
  "/help",
  "/admin",
  "/setup",
  "/callback",
  "/onboarding",
  "/book",
  "/v",
  "/menu",
  "/i",
  "/p",
  "/feedback",
  // A guest page under /reservations must never inherit Reservation's tint.
  "/reservations/manage",
  "/slot-alerts/manage",
];

/**
 * The pages that exist under the Availability root (the children of its route in `main.tsx`; the route
 * coverage test keeps the two in step). Anything else there is the not-found page, which must not
 * inherit Availability's tint: `:id` stands for one segment.
 */
const AVAILABILITY_PAGES: readonly RegExp[] = [
  /^$/,
  /^(booking-rules|history|calendar|schedules|exceptions|blocks|hours|seasonal|floor-plans|special-dates|closures|explain|map)$/,
  /^(seasonal|floor-plans)\/[^/]+$/,
  /^explain\/walk$/,
];

const AVAILABILITY_ROOT = viewPath({ view: "hub" });

const isUnknownAvailabilityPage = (path: string): boolean => {
  if (!holds(AVAILABILITY_ROOT, path)) return false;
  const rest = path.slice(AVAILABILITY_ROOT.length).replace(/^\//, "");
  return !AVAILABILITY_PAGES.some((page) => page.test(rest));
};

const normalize = (pathname: string): string => pathname.replace(/\/+$/, "").toLowerCase();

const holds = (prefix: string, path: string): boolean =>
  path === prefix || path.startsWith(`${prefix}/`);

export function resourceForPath(pathname: string, search: string): ResourceId | null {
  const path = normalize(pathname);
  if (
    NEUTRAL_ROUTES.some((neutral) => neutral === "/reservations/manage" && holds(neutral, path))
  ) {
    return null;
  }
  if (isUnknownAvailabilityPage(path)) return null;
  const match = ROUTES.filter(([prefix]) => holds(prefix, path)).reduce<
    readonly [string, Resolver] | null
  >((best, route) => (best && best[0].length >= route[0].length ? best : route), null);
  if (!match) return null;
  const resolver = match[1];
  return typeof resolver === "function" ? resolver(search) : resolver;
}

/** The resource an in-app address (`/path?query`) is about. */
export function resourceForAddress(address: string): ResourceId | null {
  const [path = "", ...query] = address.split("?");
  return resourceForPath(path, query.length > 0 ? `?${query.join("?")}` : "");
}
