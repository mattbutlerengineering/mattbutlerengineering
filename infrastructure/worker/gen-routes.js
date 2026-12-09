/**
 * Pages of the Gen SPA that really exist. Its static Worker falls back to
 * index.html with HTTP 200 for every unknown path, so the edge router answers
 * any other HTML page under /gen with 404 (body unchanged, so the SPA still
 * renders its not-found page).
 *
 * Keep in step with apps/gen/src/routes.tsx. History, templates, and settings
 * are in-page panels on the playground, not routes. gen-routes.test.js fails
 * if a route is added there and left off this list.
 *
 * React Router matches static segments case-insensitively, and a route with
 * `end: true` also matches an optional trailing slash (`/gen/callback/`).
 */

/** @param {string} pathname `url.pathname` of a request routed to the gen app. */
export function isKnownGenPath(pathname) {
  const lower = pathname.toLowerCase();
  const stripped = lower.length > 1 ? lower.replace(/\/+$/, "") : lower;
  if (stripped === "/gen" || stripped === "/gen/callback") return true;
  return /^\/gen\/s\/[^/]+$/.test(stripped);
}
