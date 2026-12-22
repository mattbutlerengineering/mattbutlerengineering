import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { pickBookingDate } from "./booking-date.js";
import { localDay } from "./local-day.js";

const VENUE_SLUG = "e2e-test-bistro";
const VENUE_NAME = "E2E Test Bistro";

async function startDetailsStep(page: Page): Promise<void> {
  await page.goto(`book/${VENUE_SLUG}`);
  await expect(page.getByRole("heading", { name: VENUE_NAME })).toBeVisible();
  await expect(page).toHaveTitle(/Book a table/);
  await pickBookingDate(page, localDay(3));
  await page.getByRole("button", { name: "Find Available Times" }).click();
  await expect(page.getByRole("heading", { name: "Choose an available time" })).toBeVisible();
  await expect(page).toHaveTitle(/Book a table/);
  await page.getByRole("option").first().click();
  await expect(page.getByLabel("Name")).toBeVisible();
  await expect(page).toHaveTitle(/Book a table/);
}

test.describe("Browser Back and Forward in the public booking flow", () => {
  test("Back steps through details and time, Forward restores details, and Back releases the hold", async ({
    directEntryPage,
  }) => {
    const releases: string[] = [];
    directEntryPage.on("request", (request) => {
      if (request.method() === "DELETE" && request.url().includes("/holds/")) {
        releases.push(request.url());
      }
    });

    await directEntryPage.setViewportSize({ width: 375, height: 667 });
    await startDetailsStep(directEntryPage);
    await directEntryPage.getByLabel("Name").fill("Browser Back Guest");
    await expect(directEntryPage).toHaveURL(/step=guest-details/);

    await directEntryPage.goBack();
    await expect(directEntryPage).toHaveURL(/step=time-slot/);
    await expect(
      directEntryPage.getByRole("heading", { name: "Choose an available time" })
    ).toBeVisible();
    await expect(directEntryPage.getByLabel("Name")).toHaveCount(0);
    await expect.poll(() => releases.length).toBeGreaterThan(0);

    await directEntryPage.goBack();
    await expect(
      directEntryPage.getByRole("button", { name: "Find Available Times" })
    ).toBeVisible();
    await expect(directEntryPage).toHaveTitle(/Book a table/);

    await directEntryPage.goForward();
    await expect(
      directEntryPage.getByRole("heading", { name: "Choose an available time" })
    ).toBeVisible();

    await directEntryPage.goForward();
    await expect(directEntryPage).toHaveURL(/step=guest-details/);
    await expect(directEntryPage.getByLabel("Name")).toBeVisible();
    await expect(directEntryPage.getByLabel("Name")).toHaveValue("Browser Back Guest");
  });

  test("a direct later-step URL falls back to the first valid step", async ({
    directEntryPage,
  }) => {
    await directEntryPage.goto(`book/${VENUE_SLUG}?step=guest-details`);
    await expect(directEntryPage.getByRole("heading", { name: VENUE_NAME })).toBeVisible();
    await expect(
      directEntryPage.getByRole("button", { name: "Find Available Times" })
    ).toBeVisible();
    await expect(directEntryPage.getByLabel("Name")).toHaveCount(0);
    await expect(directEntryPage).not.toHaveURL(/step=guest-details/);
  });

  test("in-page Back still returns from details to time", async ({ directEntryPage }) => {
    await startDetailsStep(directEntryPage);
    await directEntryPage.getByRole("button", { name: "← Back" }).click();
    await expect(
      directEntryPage.getByRole("heading", { name: "Choose an available time" })
    ).toBeVisible();
  });
});
