import { describe, expect, it } from "vitest";
import { fixtureConfigV2 } from "../test-fixture-v2.js";
import { availabilityPath } from "../availability-address.js";
import { buildAvailabilityRail, selectedRailId, type RailNode } from "./availability-rail.js";

const TODAY = "2026-10-30";
const PLANS = [
  { id: "fp-main", name: "Main floor" },
  { id: "fp-patio", name: "Patio" },
];

function rail(overrides: Partial<Parameters<typeof buildAvailabilityRail>[0]> = {}) {
  return buildAvailabilityRail({
    venueId: "venue-1",
    config: fixtureConfigV2(),
    serviceDate: TODAY,
    floorPlans: PLANS,
    isManager: true,
    ...overrides,
  });
}

const ids = (nodes: readonly RailNode[]): string[] =>
  nodes.flatMap((n) => [n.id, ...ids(n.children ?? [])]);

const find = (nodes: readonly RailNode[], id: string): RailNode | undefined => {
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = find(n.children ?? [], id);
    if (hit) return hit;
  }
  return undefined;
};

const all = (groups: ReturnType<typeof rail>) => groups.flatMap((g) => g.nodes);

describe("buildAvailabilityRail", () => {
  it("orders the groups time, then space, then the views across both", () => {
    expect(rail().map((g) => g.id)).toEqual(["top", "open", "sit", "views"]);
  });

  it("lists the three ADR-041 concepts plus booking rules at their canonical addresses", () => {
    const open = rail().find((g) => g.id === "open")!;
    expect(open.nodes.map((n) => [n.id, n.to])).toEqual([
      ["schedules", availabilityPath({ view: "schedules" })],
      ["exceptions", availabilityPath({ view: "exceptions" })],
      ["blocks", availabilityPath({ view: "blocks" })],
      ["bookingRules", availabilityPath({ view: "bookingRules" })],
    ]);
  });

  it("lists each floor plan under Floor plans", () => {
    const sit = rail().find((g) => g.id === "sit")!;
    expect(sit.nodes.map((n) => [n.label, n.to])).toEqual([
      [{ text: "Main floor" }, "/availability/floor-plans/fp-main"],
      [{ text: "Patio" }, "/availability/floor-plans/fp-patio"],
    ]);
  });

  it("still shows the rules while the config or floor plans load", () => {
    const groups = rail({ config: null, floorPlans: null });
    expect(find(all(groups), "schedules")).toBeDefined();
    expect(groups.find((g) => g.id === "sit")?.nodes).toEqual([]);
  });

  it("leaves out for a Host the editors a Host is sent away from", () => {
    const hostIds = ids(all(rail({ isManager: false })));
    expect(hostIds).not.toContain("schedules");
    expect(hostIds.some((id) => id.startsWith("floorPlan:"))).toBe(false);
    expect(hostIds).toEqual(
      expect.arrayContaining(["overview", "exceptions", "blocks", "calendar", "history", "help"])
    );
  });

  it("sends History to the availability changes in Activity", () => {
    const nodes = rail({ isManager: false }).flatMap((g) => g.nodes);
    expect(nodes.find((n) => n.id === "history")?.to).toBe(
      "/activity?category=availability&preset=all&venue=venue-1"
    );
  });

  it("marks the links that leave Availability with the page they open", () => {
    const mark = (id: string) => find(all(rail()), id)?.resource;
    expect(mark("history")).toBe("activity");
    expect(mark("help")).toBe("help");
  });

  it("links Explain this day after History, for a Host too", () => {
    const views = rail({ isManager: false }).find((g) => g.id === "views");
    expect(views?.nodes.map((n) => n.id)).toEqual(["calendar", "history", "explain", "help"]);
    expect(find(all(rail()), "explain")).toMatchObject({
      label: { key: "availabilityExplain.title" },
      to: "/availability/explain",
    });
  });

  it("keeps Explain selected while a request is walked in it", () => {
    const at = { pathname: "/availability/explain", search: "?time=19:00&channel=online" };
    expect(selectedRailId(rail(), at)).toBe("explain");
  });

  it("links the How availability works guide last in the views group", () => {
    const views = rail().find((g) => g.id === "views");
    expect(views?.nodes.map((n) => n.id)).toEqual(["calendar", "history", "explain", "help"]);
    expect(find(all(rail()), "help")).toMatchObject({
      label: { key: "availabilityHub.guide.title" },
      to: "/help#availability",
    });
  });
});

describe("selectedRailId", () => {
  const groups = rail();

  it("selects the overview on the bare address", () => {
    expect(selectedRailId(groups, { pathname: "/availability", search: "" })).toBe("overview");
  });

  it("selects each ADR-041 concept on its own path", () => {
    expect(selectedRailId(groups, { pathname: "/availability/schedules", search: "" })).toBe(
      "schedules"
    );
    expect(selectedRailId(groups, { pathname: "/availability/exceptions", search: "" })).toBe(
      "exceptions"
    );
    expect(
      selectedRailId(groups, { pathname: "/availability/blocks", search: "?close=tonight" })
    ).toBe("blocks");
  });

  it("matches a trailing slash and any case, as the router does", () => {
    expect(selectedRailId(groups, { pathname: "/Availability/Blocks/", search: "" })).toBe(
      "blocks"
    );
  });

  it("selects nothing on an address the rail does not list", () => {
    expect(selectedRailId(groups, { pathname: "/availability/nope", search: "" })).toBeNull();
  });
});
