import { test, expect } from "@playwright/test";

test.describe("404 Not Found page", () => {
  test("renders 404 heading for unknown routes", async ({ page }) => {
    await page.goto("/this-page-does-not-exist");

    await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
  });

  test("shows descriptive message", async ({ page }) => {
    await page.goto("/this-page-does-not-exist");

    await expect(page.getByText("Wrong door. That page never made the list.")).toBeVisible();
  });

  test("Back to home is one link, not a button nested in a link", async ({ page }) => {
    await page.goto("/this-page-does-not-exist");

    await expect(page.getByRole("link", { name: "Back to home" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Back to home" })).toHaveCount(0);
  });

  test("Back to home button navigates to homepage", async ({ page }) => {
    await page.goto("/this-page-does-not-exist");

    await page.getByRole("link", { name: "Back to home" }).click();

    await expect(page).toHaveURL("/");
    await expect(page.getByText("This site ships itself.")).toBeVisible();
  });

  test("unknown shipped slug renders the same 404 page and noindex", async ({ page }) => {
    await page.goto("/shipped/nope-123");

    await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
    await expect(page.getByText("Wrong door. That page never made the list.")).toBeVisible();
    await expect(page).toHaveTitle("Page not found — Matt Butler Engineering");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  });

  test("a real shipped story is not the 404 page", async ({ page }) => {
    await page.goto("/shipped/gen-point-and-refine-6935");

    await expect(page.getByRole("heading", { name: "404" })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
  });
});
