import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NEUTRAL_ROUTES, resourceForPath } from "./resource-for-path.js";

describe("resourceForPath", () => {
  it.each([
    ["/reservations", "", "reservation"],
    ["/waitlist", "", "waitlist"],
    ["/guests", "", "guest"],
    ["/booking-widget", "", "bookingWidget"],
    ["/availability", "", "availability"],
    ["/availability/hours", "", "regularHours"],
    ["/availability/hours", "?service=svc-1", "service"],
    ["/availability/seasonal", "", "seasonalHours"],
    ["/availability/seasonal/sched-9", "", "seasonalHours"],
    ["/availability/seasonal/compare", "", "seasonalHours"],
    ["/availability/seasonal/new", "", "seasonalHours"],
    ["/availability/special-dates", "", "specialDate"],
    ["/availability/closures", "", "closure"],
    ["/availability/booking-rules", "", "bookingRules"],
    ["/availability/floor-plans", "", "floorPlan"],
    ["/availability/floor-plans/fp-1", "", "floorPlan"],
    ["/floor-plans", "", "floorPlan"],
    ["/floor-plans/fp-1", "", "floorPlan"],
    ["/availability/calendar", "", "availability"],
    ["/availability/calendar", "?tab=schedules", "regularHours"],
    ["/availability/calendar", "?tab=special", "specialDate"],
    ["/availability/history", "", "availability"],
    ["/availability/explain", "", "availability"],
    ["/availability/explain/walk", "?date=2026-01-02", "availability"],
    ["/availability/map", "", "availability"],
    ["/help/availability", "", "availability"],
    ["/availability/", "", "availability"],
    ["/Availability/Hours", "", "regularHours"],
  ] as const)("%s%s -> %s", (path, search, expected) => {
    expect(resourceForPath(path, search)).toBe(expected);
  });

  it.each([
    "/briefing",
    "/night",
    "/timeline",
    "/dashboard",
    "/menus",
    "/menus/menu-1",
    "/chat",
    "/profile",
    "/settings",
    "/terminology",
    "/admin",
    "/setup",
    "/",
    "/no-such-page",
    "/reservations/manage",
    "/book/some-venue",
    "/v/some-venue",
    "/feedback/tok-123",
  ])("%s is neutral", (path) => {
    expect(resourceForPath(path, "")).toBeNull();
  });

  it.each([
    "/availability/no-such-page",
    "/availability/hours/extra",
    "/availability/seasonal/a/b",
    "/availability/floor-plans/fp-1/extra",
    "/availability/explain/walk/extra",
    "/AVAILABILITY/Nope",
  ])("an unknown page under Availability, %s, is neutral", (path) => {
    expect(resourceForPath(path, "")).toBeNull();
  });

  it("does not depend on what a Host can see", () => {
    expect(resourceForPath("/availability/hours", "")).toBe("regularHours");
  });

  it("returns null for an unparseable address without throwing", () => {
    for (const [p, s] of [
      ["", ""],
      ["not a path", "%%%"],
      ["/availability/hours", "?service=%E0%A4%A"],
      ["//", "?&&=="],
    ] as const) {
      expect(() => resourceForPath(p, s)).not.toThrow();
    }
    expect(resourceForPath("", "")).toBeNull();
    expect(resourceForPath("not a path", "%%%")).toBeNull();
  });
});

describe("route coverage", () => {
  const source = readFileSync(join(process.cwd(), "src/main.tsx"), "utf-8");
  const pathsOf = (text: string): string[] =>
    [...text.matchAll(/\bpath:\s*"([^"]+)"/g)].map((m) => m[1] as string);
  const availabilityBlock = /path:\s*"availability",[\s\S]*?\n {14}\],/.exec(source)?.[0] ?? "";
  const nested = pathsOf(availabilityBlock).slice(1);
  const nestedFull = nested.map((p) => `availability/${p}`);
  const all = [
    ...pathsOf(source.replace(availabilityBlock, "")),
    "availability",
    ...nestedFull,
  ].filter((p) => p !== "*");
  const concrete = (p: string): string => "/" + p.replace(/:[A-Za-z]+/g, "x");

  it("finds the availability children", () => {
    expect(nested.length).toBeGreaterThan(10);
  });

  it.each(all.map((p) => [p]))("route %s is mapped or explicitly neutral", (p) => {
    const path = concrete(p);
    const mapped = resourceForPath(path, "") !== null;
    const neutral = NEUTRAL_ROUTES.some((n) => path === n || path.startsWith(`${n}/`));
    expect(mapped || neutral).toBe(true);
  });
});
