/**
 * What each of the 21 resources looks like: a family (hue), a frame shape and a glyph. Rialto
 * supplies the paint behind the neutral slot names (`place-1` ... `offering-3`); this module is
 * the only place that says which slot, shape and picture stand for which resource. Ids match the
 * Terminology page's term ids, so a term lookup is a plain lookup.
 */

export type Family = "place" | "seating" | "hours" | "rules" | "guest" | "queue" | "offering";
export type Shape = "circle" | "square" | "hexagon";
export type IdentitySlot = `${Family}-${1 | 2 | 3}`;

/** Rialto icon-registry concepts (category "identity"), named for the picture. */
export type IdentityGlyph =
  | "office-building"
  | "storefront"
  | "folded-map"
  | "panel-layout"
  | "crossed-cutlery"
  | "group-of-people"
  | "clock-face"
  | "sun"
  | "alarm-clock"
  | "calendar-heart"
  | "closed-door"
  | "scroll"
  | "person"
  | "ticket"
  | "footprints"
  | "hourglass"
  | "coins"
  | "armchair"
  | "concierge-bell"
  | "calendar-clock"
  | "app-window";

export interface ResourceIdentity {
  readonly family: Family;
  readonly shape: Shape;
  readonly slot: IdentitySlot;
  readonly glyph: IdentityGlyph;
}

const SHAPES: readonly Shape[] = ["circle", "square", "hexagon"];

/** Three resources per family, in shape order (circle, square, hexagon). */
const FAMILIES: readonly (readonly [
  Family,
  readonly [string, IdentityGlyph],
  readonly [string, IdentityGlyph],
  readonly [string, IdentityGlyph],
])[] = [
  [
    "place",
    ["venueGroup", "office-building"],
    ["venue", "storefront"],
    ["floorPlan", "folded-map"],
  ],
  [
    "seating",
    ["section", "panel-layout"],
    ["table", "crossed-cutlery"],
    ["partySize", "group-of-people"],
  ],
  [
    "hours",
    ["regularHours", "clock-face"],
    ["seasonalHours", "sun"],
    ["specialHours", "alarm-clock"],
  ],
  [
    "rules",
    ["specialDate", "calendar-heart"],
    ["closure", "closed-door"],
    ["bookingRules", "scroll"],
  ],
  ["guest", ["guest", "person"], ["reservation", "ticket"], ["walkIn", "footprints"]],
  ["queue", ["waitlist", "hourglass"], ["deposit", "coins"], ["noShow", "armchair"]],
  [
    "offering",
    ["service", "concierge-bell"],
    ["availability", "calendar-clock"],
    ["bookingWidget", "app-window"],
  ],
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
    trio.map(([id, glyph], i): [string, ResourceIdentity] => [
      id,
      {
        family,
        shape: SHAPES[i] as Shape,
        slot: `${family}-${(i + 1) as 1 | 2 | 3}`,
        glyph,
      },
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
