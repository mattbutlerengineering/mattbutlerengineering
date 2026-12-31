import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { pickBookingDate } from "./booking-date.js";
import { localDay } from "./local-day.js";

/**
 * Multi-Venue Group Command Center (#13705): the `/group` portfolio, drilling into one venue's
 * host stand, and the sister-venue overflow handoff in the Booking Widget. Each journey runs at
 * desktop width and on a 375px phone, where nothing may scroll sideways.
 */

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "375px phone", width: 375, height: 812 },
] as const;

const VENUE_SLUG = "e2e-test-bistro";

// Built per call, not at module scope, so a run straddling local midnight keeps one day (#5279).
function groupVenue() {
  return {
    venueId: "ven_e2e_001",
    name: "E2E Test Bistro",
    slug: VENUE_SLUG,
    ianaTimezone: "America/New_York",
    currencyCode: "USD",
    serviceDate: localDay(0),
    bookedCovers: 64,
    seatedCovers: 18,
    completedCovers: 12,
    activeWaitlistCount: 3,
    maxEstimatedWaitMinutes: 25,
    openDepositExposureCents: 1_248_000,
    openDepositCount: 4,
    lostDemandMissesToday: 2,
  };
}

async function mockGroupTonight(page: Page): Promise<void> {
  await page.route(/\/api\/v1\/venue-groups\/[^/?]+\/tonight(\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          groupId: "vg_e2e_001",
          asOf: new Date().toISOString(),
          totals: {
            venueCount: 1,
            bookedCovers: 64,
            seatedCovers: 18,
            completedCovers: 12,
            activeWaitlistCount: 3,
            maxEstimatedWaitMinutes: 25,
            openDepositExposureCents: 1_248_000,
            openDepositCount: 4,
            lostDemandMissesToday: 2,
          },
          venues: [groupVenue()],
        },
      }),
    })
  );
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  );
  expect(overflows).toBe(false);
}

for (const viewport of VIEWPORTS) {
  test.describe(`Group Command Center — ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("/group shows the portfolio card without sideways scroll", async ({ directEntryPage }) => {
      await mockGroupTonight(directEntryPage);
      await directEntryPage.goto("group");

      await expect(
        directEntryPage.getByRole("heading", { name: "Group Command Center" })
      ).toBeVisible();
      await expect(directEntryPage.getByTestId(`group-venue-card-${VENUE_SLUG}`)).toContainText(
        "E2E Test Bistro"
      );
      await expectNoHorizontalOverflow(directEntryPage);

      // A long total stays inside its tile.
      const total = directEntryPage.getByText("$12,480.00", { exact: true }).first();
      await expect(total).toBeVisible();
      expect(
        await total.evaluate((el) => {
          const text = document.createRange();
          text.selectNodeContents(el);
          return (
            text.getBoundingClientRect().right <= el.parentElement!.getBoundingClientRect().right
          );
        })
      ).toBe(true);
    });

    test("drilling into a venue opens its host stand", async ({ directEntryPage }) => {
      await mockGroupTonight(directEntryPage);
      await directEntryPage.goto("group");

      await directEntryPage
        .getByTestId(`group-venue-card-${VENUE_SLUG}`)
        .getByRole("button", { name: /Host stand/i })
        .click();

      await expect(directEntryPage).toHaveURL(/\/host$/);
    });

    test("a sold-out night offers sister-venue slots that hand off to their booking page", async ({
      directEntryPage,
    }) => {
      const day = localDay(3);
      await directEntryPage.route("**/public/v1/venues/*/availability?*", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: [] }),
        })
      );
      await directEntryPage.route("**/public/v1/venues/*/overflow-availability*", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            siblings: [
              {
                name: "Harbor Annex",
                slug: "harbor-annex",
                ianaTimezone: "America/New_York",
                slots: [`${day}T19:00:00`, `${day}T19:30:00`],
              },
            ],
          }),
        })
      );

      await directEntryPage.goto(`book/${VENUE_SLUG}`);
      await pickBookingDate(directEntryPage, day);
      await directEntryPage.getByRole("button", { name: "Find Available Times" }).click();

      const overflow = directEntryPage.getByTestId("sister-venue-overflow");
      await expect(overflow).toBeVisible();
      await expect(overflow.getByRole("heading", { name: "Harbor Annex" })).toBeVisible();
      const slot = overflow.getByRole("link", { name: /Book Harbor Annex at/ }).first();
      await expect(slot).toHaveAttribute("href", /\/book\/harbor-annex\?.*source=group_overflow/);
      await expectNoHorizontalOverflow(directEntryPage);
    });
  });
}
