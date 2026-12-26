/**
 * Pages of the Hospitality SPA that really exist. Its static Worker falls back
 * to index.html with HTTP 200 for every unknown path, so the edge router
 * answers any other HTML page under /hospitality with 404 (body unchanged, so
 * the SPA still renders its not-found page). The same app is also served at
 * the root of eat-sheet.com, so this matcher accepts both `/hospitality/...`
 * and host-root paths.
 *
 * Keep in step with apps/hospitality/src/main.tsx. hospitality-routes.test.js
 * reconstructs that table and fails if a production route is added there and
 * left off this list. The DEV-only `/dev/identity-sheet` route is omitted on
 * purpose: a production build drops it, so the public URL is a 404.
 *
 * React Router matches static segments case-insensitively, and a trailing
 * slash still matches the same page (`/hospitality/timeline/`).
 */

const STATIC_PATHS = new Set([
  "/",
  "/callback",
  "/onboarding",
  "/timeline",
  "/dashboard",
  "/group",
  "/activity",
  "/reservations",
  "/reservations/manage",
  "/slot-alerts/manage",
  "/guests",
  "/host",
  "/waitlist",
  "/events",
  "/briefing",
  "/night",
  "/floor-plans",
  "/availability",
  "/availability/booking-rules",
  "/availability/history",
  "/availability/calendar",
  "/availability/schedules",
  "/availability/exceptions",
  "/availability/blocks",
  "/availability/hours",
  "/availability/seasonal",
  "/availability/seasonal/new",
  "/availability/seasonal/compare",
  "/availability/floor-plans",
  "/availability/special-dates",
  "/availability/closures",
  "/availability/explain",
  "/availability/explain/walk",
  "/availability/map",
  "/help/availability",
  "/terminology",
  "/menus",
  "/booking-widget",
  "/chat",
  "/profile",
  "/settings",
  "/admin",
  "/setup",
  "/setup/hours",
]);

const DYNAMIC_PATHS = [
  /^\/book\/[^/]+$/,
  /^\/book\/[^/]+\/checkout$/,
  /^\/v\/[^/]+$/,
  /^\/menu\/[^/]+$/,
  /^\/menu\/[^/]+\/[^/]+$/,
  /^\/i\/[^/]+$/,
  /^\/p\/[^/]+$/,
  /^\/feedback\/[^/]+$/,
  /^\/events\/[^/]+$/,
  /^\/floor-plans\/[^/]+$/,
  /^\/availability\/seasonal\/[^/]+$/,
  /^\/availability\/floor-plans\/[^/]+$/,
  /^\/menus\/[^/]+$/,
];

/**
 * App-relative path for a public URL. Apex URLs carry the `/hospitality`
 * mount; eat-sheet.com serves the same pages at the host root, and still
 * accepts a legacy `/hospitality` prefix.
 *
 * @param {string} pathname
 */
function hospitalityAppPath(pathname) {
  const lower = pathname.toLowerCase();
  const unmounted =
    lower === "/hospitality" || lower.startsWith("/hospitality/")
      ? lower.slice("/hospitality".length) || "/"
      : lower;
  return unmounted.length > 1 ? unmounted.replace(/\/+$/, "") : unmounted;
}

/**
 * @param {string} pathname `url.pathname` of a request routed to the hospitality app.
 */
export function isKnownHospitalityPath(pathname) {
  const path = hospitalityAppPath(pathname);
  if (STATIC_PATHS.has(path)) return true;
  return DYNAMIC_PATHS.some((pattern) => pattern.test(path));
}
