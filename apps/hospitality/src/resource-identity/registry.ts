/**
 * What each of the 21 resources looks like: a family and a hue slot. Rialto supplies the paint
 * behind the neutral slot names (`place-1` ... `offering-3`); this module is the only place that
 * says which slot stands for which resource, and `stickers/` holds each resource's drawing. Ids
 * match the Terminology page's term ids, so a term lookup is a plain lookup.
 */

export type Family = "place" | "seating" | "hours" | "rules" | "guest" | "queue" | "offering";
export type IdentitySlot = `${Family}-${1 | 2 | 3}`;

export interface ResourceIdentity {
  readonly family: Family;
  readonly slot: IdentitySlot;
}

/** Three resources per family, in slot order. */
const FAMILIES: readonly (readonly [Family, string, string, string])[] = [
  ["place", "venueGroup", "venue", "floorPlan"],
  ["seating", "section", "table", "partySize"],
  ["hours", "regularHours", "seasonalHours", "specialHours"],
  ["rules", "specialDate", "closure", "bookingRules"],
  ["guest", "guest", "reservation", "walkIn"],
  ["queue", "waitlist", "deposit", "noShow"],
  ["offering", "service", "availability", "bookingWidget"],
];

/** The 21 resources, listed explicitly so no action or relation term can join by accident. */
export const RESOURCE_IDS = [
  "venueGroup",
  "venue",
  "floorPlan",
  "section",
  "table",
  "partySize",
  "regularHours",
  "seasonalHours",
  "specialHours",
  "specialDate",
  "closure",
  "bookingRules",
  "guest",
  "reservation",
  "walkIn",
  "waitlist",
  "deposit",
  "noShow",
  "service",
  "availability",
  "bookingWidget",
] as const;

export type ResourceId = (typeof RESOURCE_IDS)[number];

const REGISTRY: ReadonlyMap<string, ResourceIdentity> = new Map(
  FAMILIES.flatMap(([family, ...trio]) =>
    trio.map((id, i): [string, ResourceIdentity] => [
      id,
      { family, slot: `${family}-${(i + 1) as 1 | 2 | 3}` },
    ])
  )
);

/** The identity of a resource. Total over `ResourceId`: registry.test.ts fails on a missing entry. */
export function identityOf(id: ResourceId): ResourceIdentity {
  return REGISTRY.get(id) as ResourceIdentity;
}

const RESOURCE_ID_SET: ReadonlySet<string> = new Set(RESOURCE_IDS);

export function isResourceId(id: string): id is ResourceId {
  return RESOURCE_ID_SET.has(id);
}

/** The identity a Terminology term draws, or null for actions, relations and `pause`. */
export function identityForTerm(termId: string): ResourceIdentity | null {
  return isResourceId(termId) ? identityOf(termId) : null;
}
