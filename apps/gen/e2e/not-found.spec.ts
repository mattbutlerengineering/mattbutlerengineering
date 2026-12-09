import { test, expect } from "@playwright/test";

test.describe("Unknown Gen paths", () => {
  test("an unknown path renders not-found, and Back to Gen returns to the landing", async ({
    page,
  }) => {
    await page.goto("does-not-exist");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try Gen" })).toHaveCount(0);

    await page.getByRole("link", { name: "Back to Gen" }).click();
    await expect(
      page.getByRole("heading", { name: "Turn a prompt into a live interface with Gen" })
    ).toBeVisible();
  });

  test("history, templates, and settings are panels, not pages", async ({ page }) => {
    for (const path of ["history", "templates", "settings"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    }
  });

  test("the landing, callback, and shared spec routes still render", async ({ page }) => {
    await page.goto("");
    await expect(
      page.getByRole("heading", { name: "Turn a prompt into a live interface with Gen" })
    ).toBeVisible();

    await page.goto("callback");
    await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();

    await page.route("**/api/gen/specs/*", (route) =>
      route.fulfill({ status: 404, contentType: "application/json", body: '{"error":"not found"}' })
    );
    await page.goto("s/still-a-real-route");
    await expect(page.getByRole("heading", { name: "Spec not found" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Page not found" })).toHaveCount(0);
  });
});
