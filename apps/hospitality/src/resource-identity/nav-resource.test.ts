import { describe, it, expect } from "vitest";
import { buildNavSections } from "../nav-sections.js";
import {
  buildAvailabilityRail,
  type RailNode,
} from "../components/availability/rail/availability-rail.js";
import { fixtureConfigV2 } from "../components/availability/test-fixture-v2.js";
import type { VenueReadiness } from "../hooks/useVenueReadiness.js";
import { resourceForPath } from "./resource-for-path.js";

const OPERATIONAL: VenueReadiness = {
  status: "operational",
  completedSteps: ["onboarding", "operating-hours", "floor-plan"],
  nextStep: null,
  progress: 100,
};
const SETUP: VenueReadiness = {
  status: "setup",
  completedSteps: ["onboarding"],
  nextStep: "operating-hours",
  progress: 33,
};

const resourceOfAddress = (to: string) => {
  const [path = "", search = ""] = to.split("?");
  return resourceForPath(path, search ? `?${search}` : "");
};

const flatten = (nodes: readonly RailNode[]): RailNode[] =>
  nodes.flatMap((n) => [n, ...flatten(n.children ?? [])]);

describe("nav items carry the resource their route names", () => {
  const cases = [
    ["operational", OPERATIONAL],
    ["setup", SETUP],
  ] as const;
  it.each(cases)("%s sections", (_name, readiness) => {
    const items = buildNavSections(readiness).flatMap((s) => s.items);
    expect(items.length).toBeGreaterThan(2);
    for (const item of items) {
      expect(item.action.type).toBe("route");
      if (item.action.type !== "route") continue;
      expect(item.resource ?? null, item.id).toBe(resourceOfAddress(item.action.path));
    }
  });

  it("names the five resource items and leaves utility items bare", () => {
    const byId = new Map(
      buildNavSections(OPERATIONAL)
        .flatMap((s) => s.items)
        .map((i) => [i.id, i.resource] as const)
    );
    expect(byId.get("reservations")).toBe("reservation");
    expect(byId.get("waitlist")).toBe("waitlist");
    expect(byId.get("guests")).toBe("guest");
    expect(byId.get("availability")).toBe("availability");
    expect(byId.get("booking-widget")).toBe("bookingWidget");
    for (const id of ["settings", "help", "home", "menus"]) {
      expect(byId.get(id), id).toBeUndefined();
    }
  });
});

describe("rail nodes carry the resource their address names", () => {
  it("every node, records included", () => {
    const groups = buildAvailabilityRail({
      venueId: "venue-1",
      config: fixtureConfigV2(),
      serviceDate: "2026-10-30",
      floorPlans: [{ id: "fp-1", name: "Main" }],
      isManager: true,
    });
    const nodes = groups.flatMap((g) => flatten(g.nodes));
    // ADR-041 folded legacy availability nav entries down to 10 nodes.
    expect(nodes.length).toBeGreaterThanOrEqual(10);
    // These two leave Availability: `availability-rail.test.ts` pins the page sticker they wear.
    for (const node of nodes.filter((n) => n.id !== "history" && n.id !== "help")) {
      expect(node.resource ?? null, node.id).toBe(resourceOfAddress(node.to));
    }
    expect(nodes.find((n) => n.id === "floorPlan:fp-1")?.resource).toBe("floorPlan");
    expect(nodes.find((n) => n.id === "schedules")?.resource).toBe("regularHours");
    expect(nodes.find((n) => n.id === "exceptions")?.resource).toBe("dateException");
    expect(nodes.find((n) => n.id === "blocks")?.resource).toBe("closure");
  });
});
