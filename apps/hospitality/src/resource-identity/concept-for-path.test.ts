import { describe, expect, it } from "vitest";
import { conceptForPath } from "./concept-for-path.js";
import { NEUTRAL_ROUTES, resourceForPath } from "./resource-for-path.js";
import { CONCEPT_IDS } from "./registry.js";

describe("conceptForPath", () => {
  it.each([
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
    ["/Settings/", "settings"],
    ["/admin/users", "users"],
  ])("%s is the %s concept", (path, concept) => {
    expect(conceptForPath(path)).toBe(concept);
  });

  it("names no concept for a resource page, a guest surface, or an unknown path", () => {
    for (const path of [
      "/reservations",
      "/guests",
      "/book",
      "/menu",
      "/reservations/manage",
      "/x",
    ]) {
      expect(conceptForPath(path), path).toBeNull();
    }
    // "/menu" (guest menu) must not take the Menus concept of "/menus".
    expect(conceptForPath("/menus")).toBe("menus");
  });

  it("only names a concept where no resource owns the page", () => {
    for (const route of NEUTRAL_ROUTES) {
      if (conceptForPath(route) !== null) expect(resourceForPath(route, ""), route).toBeNull();
    }
  });

  it("reaches every concept that has a page (chat is a panel, not a route)", () => {
    const reached = new Set(NEUTRAL_ROUTES.flatMap((route) => conceptForPath(route) ?? []));
    for (const concept of CONCEPT_IDS.filter((id) => id !== "chat")) {
      expect(reached.has(concept), concept).toBe(true);
    }
  });
});
