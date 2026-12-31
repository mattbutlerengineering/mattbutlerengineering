import type { AvailabilityConfigV2 } from "@mbe/types";
import {
  availabilityHistoryPath,
  availabilityPath,
  isTodaysPage,
  parseAvailabilityEntry,
} from "../availability-address.js";
import type { StickerId } from "../../../resource-identity/registry.js";
import { conceptForPath } from "../../../resource-identity/concept-for-path.js";
import { resourceForAddress } from "../../../resource-identity/resource-for-path.js";

/**
 * The Availability rail (#9944): every Availability screen as one tree, time first (the rules, in
 * the order they win), then space (floor plans), then the views across both. Each node is an
 * address, so the rail is the map a Manager reads while editing, and the way to every screen.
 * Pure, so the layout and its tests read the same tree.
 */

/** The catalog keys the rail's fixed nodes and headings use. */
export type RailKey =
  | "availabilityHub.rail.overview"
  | "availabilityHub.rail.groups.open"
  | "availabilityHub.rail.groups.sit"
  | "availabilityHub.rail.groups.views"
  | "availabilityV2.routes.schedules"
  | "availabilityV2.routes.exceptions"
  | "availabilityV2.routes.blocks"
  | "availabilityHub.routes.regularHours"
  | "availabilityHub.routes.seasonalHours"
  | "availabilityHub.routes.specialDates"
  | "availabilityHub.hub.closures.title"
  | "availabilityHub.routes.bookingRules"
  | "availabilityHub.routes.calendar"
  | "availabilityHub.routes.history"
  | "availabilityExplain.title"
  | "availabilityHub.guide.title";

/** A fixed node is named by a catalog key; a record (a service, a schedule, a plan) by its name. */
export type RailLabel = { readonly key: RailKey } | { readonly text: string };

export interface RailNode {
  readonly id: string;
  readonly label: RailLabel;
  readonly to: string;
  readonly children?: readonly RailNode[];
  /** The resource the node's address is about; set by `buildAvailabilityRail`. */
  readonly resource?: StickerId;
}

export interface RailGroup {
  readonly id: "top" | "open" | "sit" | "views";
  /** None for the top group, which holds only the overview. */
  readonly heading?: RailKey;
  readonly nodes: readonly RailNode[];
}

export interface RailInput {
  readonly venueId: string | null;
  /** `null` while the config loads: the rules still show, with no records under them yet. */
  readonly config: AvailabilityConfigV2 | null;
  /** The service date superseded regular weeks are judged on (`currentServiceDate`). */
  readonly serviceDate: string;
  readonly floorPlans: readonly { readonly id: string; readonly name: string }[] | null;
  /** A Host is sent away from regular and seasonal hours, so the rail leaves them out. */
  readonly isManager: boolean;
}

/** The "How availability works" guide (#10034); not an Availability address, so no address builder. */
const GUIDE_PATH = "/help#availability";

const V2_ROUTE_LABELS = {
  schedules: "availabilityV2.routes.schedules",
  exceptions: "availabilityV2.routes.exceptions",
  blocks: "availabilityV2.routes.blocks",
} as const;

const withResource = (node: RailNode): RailNode => {
  // History and the guide leave Availability, so they wear the sticker of the page they open.
  const resource = resourceForAddress(node.to) ?? conceptForPath(node.to.split(/[?#]/)[0]!);
  const children = node.children?.map(withResource);
  return {
    ...node,
    ...(resource && { resource }),
    ...(children && { children }),
  };
};

export function buildAvailabilityRail(input: RailInput): RailGroup[] {
  return railGroups(input).map((group) => ({ ...group, nodes: group.nodes.map(withResource) }));
}

function railGroups(input: RailInput): RailGroup[] {
  const { floorPlans, isManager } = input;
  const managerOnly: RailNode[] = isManager
    ? [
        {
          id: "schedules",
          label: { key: V2_ROUTE_LABELS.schedules },
          to: availabilityPath({ view: "schedules" }),
        },
      ]
    : [];
  return [
    {
      id: "top",
      nodes: [
        {
          id: "overview",
          label: { key: "availabilityHub.rail.overview" },
          to: availabilityPath({ view: "hub" }),
        },
      ],
    },
    {
      id: "open",
      heading: "availabilityHub.rail.groups.open",
      nodes: [
        ...managerOnly,
        {
          id: "exceptions",
          label: { key: V2_ROUTE_LABELS.exceptions },
          to: availabilityPath({ view: "exceptions" }),
        },
        {
          id: "blocks",
          label: { key: V2_ROUTE_LABELS.blocks },
          to: availabilityPath({ view: "blocks" }),
        },
        {
          id: "bookingRules",
          label: { key: "availabilityHub.routes.bookingRules" },
          to: availabilityPath({ view: "bookingRules" }),
        },
      ],
    },
    {
      id: "sit",
      heading: "availabilityHub.rail.groups.sit",
      // The floor plan editor is Manager-only; a Host gets a plan to view in #9944 S3.
      nodes: (isManager ? (floorPlans ?? []) : []).map((p) => ({
        id: `floorPlan:${p.id}`,
        label: { text: p.name },
        to: availabilityPath({ view: "floorPlans", floorPlanId: p.id }),
      })),
    },
    {
      id: "views",
      heading: "availabilityHub.rail.groups.views",
      nodes: [
        {
          id: "calendar",
          label: { key: "availabilityHub.routes.calendar" },
          to: availabilityPath({ view: "calendar" }),
        },
        {
          id: "history",
          label: { key: "availabilityHub.routes.history" },
          to: availabilityHistoryPath(input.venueId),
        },
        {
          id: "explain",
          label: { key: "availabilityExplain.title" },
          to: availabilityPath({ view: "explain" }),
        },
        {
          id: "help",
          label: { key: "availabilityHub.guide.title" },
          to: GUIDE_PATH,
        },
      ],
    },
  ];
}

const normalPath = (pathname: string): string => pathname.replace(/\/+$/, "").toLowerCase() || "/";

/**
 * How well a node's address matches the current one: `-1` for no match, else the number of the
 * node's own query params the current query carries. Params the node does not name (a dialog,
 * `?from=`) never stop a match.
 */
function matchScore(to: string, pathname: string, params: URLSearchParams): number {
  const [path = "", query = ""] = to.split("?");
  if (normalPath(path) !== pathname) return -1;
  const own = [...new URLSearchParams(query)];
  return own.every(([k, v]) => params.get(k) === v) ? own.length : -1;
}

const hasNode = (groups: readonly RailGroup[], id: string): boolean =>
  groups.some((g) => g.nodes.some((n) => n.id === id));

/**
 * The node the current address opens: the one whose path matches and whose own query params the
 * address carries most of, so `hours?service=x` selects that service over Regular hours. First in
 * rail order on a tie; `null` when the rail lists no node there.
 */
export function selectedRailId(
  groups: readonly RailGroup[],
  location: { readonly pathname: string; readonly search: string }
): string | null {
  const pathname = normalPath(location.pathname);
  const params = new URLSearchParams(location.search);
  let best: { id: string; score: number } | null = null;
  const visit = (nodes: readonly RailNode[]) => {
    for (const node of nodes) {
      const score = matchScore(node.to, pathname, params);
      if (score >= 0 && (best === null || score > best.score)) best = { id: node.id, score };
      visit(node.children ?? []);
    }
  };
  groups.forEach((g) => visit(g.nodes));
  const found = (best as { id: string } | null)?.id ?? null;
  if (found) return found;
  // Today's Schedules layer edits the weekly hours, regular and seasonal alike (until #9944 S6).
  const tab = isTodaysPage(location.pathname) ? parseAvailabilityEntry(params).tab : undefined;
  if (tab === "schedules" && hasNode(groups, "hours")) return "hours";
  // The old Special dates tab stays reachable by its address until S6 deletes the page.
  return tab === "special" && hasNode(groups, "specialDates") ? "specialDates" : null;
}
