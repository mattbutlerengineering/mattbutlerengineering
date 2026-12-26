/**
 * Pages of the marketing SPA that really exist (#9977). The marketing static
 * Worker falls back to index.html with HTTP 200 for every unknown path, so the
 * edge router answers any other HTML page with 404 (body unchanged, so the
 * SPA still renders its not-found page).
 *
 * Keep in step with apps/marketing/src/utils/route-meta-data.ts and the
 * marketing entries of public/sitemap.xml; marketing-routes.test.js pins both.
 * `/shipped/<slug>` is a real page only when the slug is in the generated
 * story list. Any other slug is a 404, same as an unknown top-level path.
 */
import { DESIGN_SLUGS } from "./design-slugs.generated.js";
import { SHIPPED_SLUGS } from "./shipped-slugs.generated.js";

// "/weekly" is a retired page App.tsx still redirects to "/" (#8949); keep it 200.
const KNOWN_PATHS = new Set([
  "/",
  "/status",
  "/work/chat-fills-forms",
  "/metrics",
  "/acmm",
  "/ai-health",
  // #11528 added the Observability page to route-meta-data.ts and the sitemap
  // but not here, so the edge router answered it 404 while the SPA rendered it.
  "/observability",
  "/shipped",
  "/designs",
  "/weekly",
]);
const SHIPPED_SLUG_SET = new Set(SHIPPED_SLUGS);
const DESIGN_SLUG_SET = new Set(DESIGN_SLUGS);
const DESIGN_PAGE = /^\/designs\/([^/]+)$/i;
// The `/shipped` prefix is case-insensitive, like React Router. The slug is
// not: the story page looks it up exactly, and a case mismatch renders
// NotFoundPage.
const SHIPPED_STORY = /^\/shipped\/([^/]+)$/i;

/** @param {string} pathname `url.pathname` of a request routed to the marketing app. */
export function isKnownMarketingPath(pathname) {
  // React Router matches static paths case-insensitively by default
  // (`caseSensitive` defaults to `false`), so fold case here too —
  // KNOWN_PATHS is lowercase.
  const stripped = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  if (KNOWN_PATHS.has(stripped.toLowerCase())) return true;
  const story = SHIPPED_STORY.exec(stripped);
  if (story !== null) return SHIPPED_SLUG_SET.has(story[1]);
  const design = DESIGN_PAGE.exec(stripped);
  return design !== null && DESIGN_SLUG_SET.has(design[1]);
}
