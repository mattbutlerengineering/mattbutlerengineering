import { test, expect } from "@playwright/test";

// Both pages are public: a signed-out visitor, no stored session.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe("Error pages", () => {
  test("an unknown address shows the 404 page with a way home", async ({ page }) => {
    await page.goto("no-such-page");

    await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to the home page" })).toBeVisible();
  });

  test("a page whose code will not load shows the 5xx page with a reload", async ({ page }) => {
    // The lazy chunk for the public menu: a source module in dev, a hashed asset in a build.
    await page.route(/\/PublicMenusPage[^/]*\.(tsx|js)(\?.*)?$/, (route) => route.abort());

    await page.goto("menu/any-venue");

    await expect(
      page.getByRole("heading", { level: 1, name: "The kitchen dropped a plate." })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  });
});
