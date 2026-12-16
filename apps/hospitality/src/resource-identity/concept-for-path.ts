/**
 * Which concept a dashboard page is about, for the sticker in its header (ADR-071). Only the pages
 * `resource-for-path.ts` lists as neutral can name a concept: a page that names a resource wears
 * that resource's sticker, so callers ask `resourceForPath` first. Pure, like its sibling.
 * Chat is a panel, not a route, so it has no entry.
 */
import type { ConceptId } from "./registry.js";

/** Path prefix (lower-case, no trailing slash) to the concept a page under it is about. */
const CONCEPT_ROUTES: readonly (readonly [string, ConceptId])[] = [
  ["/dashboard", "dashboard"],
  ["/briefing", "briefing"],
  ["/timeline", "timeline"],
  ["/host", "host"],
  ["/night", "night"],
  ["/menus", "menus"],
  ["/events", "events"],
  ["/profile", "profile"],
  ["/settings", "settings"],
  ["/terminology", "terminology"],
  ["/admin", "users"],
];

const normalize = (pathname: string): string => pathname.replace(/\/+$/, "").toLowerCase();

export function conceptForPath(pathname: string): ConceptId | null {
  const path = normalize(pathname);
  const match = CONCEPT_ROUTES.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  return match ? match[1] : null;
}
