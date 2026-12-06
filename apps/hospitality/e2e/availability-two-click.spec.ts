import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { buildAvailabilityRail } from "../src/components/availability/rail/availability-rail.js";

/**
 * The two-click acceptance criterion of #9944: from the Availability section a Manager reaches
 * every rail destination in at most two clicks, at a desktop and a phone viewport. On a phone the
 * rail is the sidebar's drawer, so opening it is one click and the destination's link the other.
 * The destinations come from the rail definition, so a new rail item is covered automatically.
 */

const VIEWPORTS = [
  { name: "1280x720", size: { width: 1280, height: 720 }, drawer: false },
  { name: "375x812", size: { width: 375, height: 812 }, drawer: true },
] as const;

// Top-level rail nodes that are Availability screens; the help guide leaves the section, and the
// overview is where the walk starts. The demo venue's floor plan is `mockApi`'s fixture.
const DESTINATIONS = buildAvailabilityRail({
  config: null,
  serviceDate: "2026-01-01",
  floorPlans: [{ id: "fp_e2e_001", name: "Main Floor" }],
  isManager: true,
})
  .flatMap((group) => group.nodes)
  .filter((node) => node.id !== "overview" && node.id !== "help")
  .map((node) => ({ id: node.id, to: node.to }));

const rail = (page: Page) => page.getByRole("navigation", { name: "Availability sections" });

test.describe("Availability two-click reach (#9944)", () => {
  test("the rail definition lists the destinations the issue names", () => {
    const ids = DESTINATIONS.map((d) => d.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "hours",
        "seasonal",
        "specialDates",
        "closures",
        "bookingRules",
        "calendar",
      ])
    );
    expect(ids.some((id) => id.startsWith("floorPlan:"))).toBe(true);
  });

  for (const viewport of VIEWPORTS) {
    for (const destination of DESTINATIONS) {
      test(`${destination.id} is at most two clicks away at ${viewport.name}`, async ({
        mockedPage: page,
      }) => {
        await page.setViewportSize(viewport.size);
        await page.goto("availability");
        const link = rail(page).locator(`a[href$="${destination.to}"]`).first();
        // The click budget: on a phone the drawer is the first click, the link the second. A
        // destination hidden behind any further expand is not visible here, so this fails.
        if (viewport.drawer) {
          await expect(link).not.toBeInViewport();
          await page.getByRole("button", { name: "Open sidebar" }).click();
        }
        await link.scrollIntoViewIfNeeded();
        await expect(link).toBeVisible();
        await link.click();
        await expect(page).toHaveURL((url) => (url.pathname + url.search).endsWith(destination.to));
      });
    }
  }
});
