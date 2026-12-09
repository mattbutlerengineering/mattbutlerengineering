import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("a fresh load and a reload land the first Tab on the skip link", async ({ page }) => {
  await page.goto("components/button");
  const heading = page.getByRole("heading", { level: 1, name: "Button" });
  await expect(heading).toBeVisible();
  await expect(page.locator("#main-content")).not.toBeFocused();

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();

  await page.reload();
  await expect(heading).toBeVisible();
  await expect(page.locator("#main-content")).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
});

test("activating the skip link moves focus to main", async ({ page }) => {
  await page.goto("components/button");
  await expect(page.getByRole("heading", { level: 1, name: "Button" })).toBeVisible();

  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await expect(skip).toHaveAttribute("href", "#main-content");

  await page.keyboard.press("Enter");

  await expect(page.locator("#main-content")).toBeFocused();
  await expect(page).toHaveURL(/#main-content$/);
});

test("the docs home keeps the skip link first, and a client navigation focuses main", async ({
  page,
}) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("#main-content")).not.toBeFocused();

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();

  await page.getByRole("button", { name: "Browse components" }).click();
  await expect(page).not.toHaveURL(/\/rialto\/?$/);
  await expect(page.locator("#main-content")).toBeFocused();
});

test("a sidebar navigation focuses main, including a swap into the demo shell", async ({
  page,
}) => {
  await page.goto("components/button");
  await expect(page.getByRole("heading", { level: 1, name: "Button" })).toBeVisible();

  const sidebar = page.getByRole("navigation", { name: "Component navigation" });
  await sidebar.getByRole("link", { name: "Input", exact: true }).click();
  await expect(page).toHaveURL(/\/components\/input$/);
  await expect(page.getByRole("heading", { level: 1, name: "Input" })).toBeVisible();
  await expect(page.locator("#main-content")).toBeFocused();

  await sidebar.getByRole("link", { name: "Sign In", exact: true }).click();
  await expect(page).toHaveURL(/\/demos\/login$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Sign in to your account" })
  ).toBeVisible();
  await expect(page.locator("#main-content")).toBeFocused();
});

test("a fresh 404 keeps the skip link first, and leaving it focuses main", async ({ page }) => {
  await page.goto("no-such-page");
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expect(page.locator("#main-content")).not.toBeFocused();

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();

  await page
    .getByRole("navigation", { name: "Component navigation" })
    .getByRole("link", { name: "Button", exact: true })
    .click();
  await expect(page).toHaveURL(/\/components\/button$/);
  await expect(page.getByRole("heading", { level: 1, name: "Button" })).toBeVisible();
  await expect(page.locator("#main-content")).toBeFocused();
});

test("a narrow viewport still gives the first Tab to the skip link", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("components/button");
  await expect(page.getByRole("heading", { level: 1, name: "Button" })).toBeVisible();
  await expect(page.locator("#main-content")).not.toBeFocused();

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
});
