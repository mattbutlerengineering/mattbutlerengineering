import { test, expect, type Page } from "@playwright/test";
import { mockApi } from "./api-mocks.js";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

test.use({ storageState: { cookies: [], origins: [] } });

const SHOTS = join(import.meta.dirname, "screenshots");

async function openDemo(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await mockApi(page);
  await page.goto("");
  await expect(page.getByRole("button", { name: "Try the demo" })).toBeVisible();
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Timeline" })).toBeVisible();
}

test.describe("signed-out Hospitality demo", () => {
  test("desktop visitor can try the demo and open the main screens", async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await openDemo(page, 1280, 720);
    await page.screenshot({
      path: join(SHOTS, "public-demo-desktop-timeline.png"),
      fullPage: true,
    });

    await page.goto("reservations");
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Reservations" })).toBeVisible();
    await page.screenshot({
      path: join(SHOTS, "public-demo-desktop-reservations.png"),
      fullPage: true,
    });

    for (const path of ["waitlist", "guests", "floor-plans", "availability", "activity"]) {
      await page.goto(path);
      await expect(page.getByTestId("demo-banner")).toBeVisible();
      await expect(page.getByRole("heading").first()).toBeVisible();
    }

    await page.goto("book/demo");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.screenshot({ path: join(SHOTS, "public-demo-desktop-booking.png"), fullPage: true });
  });

  test("375px visitor can try the demo and open the guest booking page", async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await openDemo(page, 375, 812);
    await page.screenshot({ path: join(SHOTS, "public-demo-375-timeline.png"), fullPage: true });
    await page.goto("book/demo");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.screenshot({ path: join(SHOTS, "public-demo-375-booking.png"), fullPage: true });
  });
});
