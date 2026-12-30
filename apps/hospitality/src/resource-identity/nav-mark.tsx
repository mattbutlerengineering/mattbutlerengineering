import type { ReactElement } from "react";
import { ResourceChip, type ResourceChipSize } from "./ResourceChip.js";
import type { ConceptId, ResourceId, StickerId } from "./registry.js";
import { controlGlyphForNavId, UtilityIcon, type ControlGlyph } from "./UtilityIcon.js";

/** The concept a sidebar or palette item stands for, by its nav id; resources come from the route. */
const CONCEPT_BY_NAV_ID: Readonly<Record<string, ConceptId>> = {
  home: "dashboard",
  briefing: "briefing",
  timeline: "timeline",
  host: "host",
  night: "night",
  menus: "menus",
  events: "events",
  chat: "chat",
  "chat-panel": "chat",
  profile: "profile",
  settings: "settings",
  terminology: "terminology",
  admin: "users",
  activity: "activity",
};

function conceptForNavId(navId: string): ConceptId | null {
  return Object.hasOwn(CONCEPT_BY_NAV_ID, navId) ? (CONCEPT_BY_NAV_ID[navId] ?? null) : null;
}

export type NavMarkSpec =
  | { readonly kind: "sticker"; readonly id: StickerId }
  | { readonly kind: "control"; readonly glyph: ControlGlyph };

/**
 * What a sidebar or palette item wears beside its label (ADR-071, ADR-072): its resource's sticker,
 * else its concept's sticker, else (for a control only) a line glyph. Anything else gets no mark,
 * never a generic fallback glyph.
 */
export function navMarkOf(navId: string, resource?: ResourceId): NavMarkSpec | null {
  if (resource) return { kind: "sticker", id: resource };
  const concept = conceptForNavId(navId);
  if (concept) return { kind: "sticker", id: concept };
  const glyph = controlGlyphForNavId(navId);
  return glyph ? { kind: "control", glyph } : null;
}

export function NavMark({
  navId,
  resource,
  size = 20,
}: {
  readonly navId: string;
  readonly resource?: ResourceId | undefined;
  readonly size?: ResourceChipSize;
}): ReactElement | null {
  const mark = navMarkOf(navId, resource);
  if (mark === null) return null;
  return mark.kind === "sticker" ? (
    <ResourceChip resource={mark.id} size={size} />
  ) : (
    <UtilityIcon glyph={mark.glyph} />
  );
}
