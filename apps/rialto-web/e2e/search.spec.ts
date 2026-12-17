import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
});

test("search input exists in sidebar", async ({ page }) => {
  const search = page.getByPlaceholder(/search|filter/i);
  await expect(search).toBeVisible();
});

test("typing in search filters sidebar links", async ({ page }) => {
  const search = page.getByPlaceholder(/search|filter/i);
  const nav = page.locator("nav");

  const linksBefore = await nav.getByRole("link").count();
  expect(linksBefore).toBeGreaterThan(5);

  await search.fill("button");

  await expect.poll(() => nav.getByRole("link").count()).toBeLessThan(linksBefore);
  // .first() — the filter also matches "IconButton", so more than one link
  // legitimately contains "button".
  await expect(nav.getByRole("link", { name: /button/i }).first()).toBeVisible();
});

test("clearing search restores all links", async ({ page }) => {
  const search = page.getByPlaceholder(/search|filter/i);
  const nav = page.locator("nav");

  const initialCount = await nav.getByRole("link").count();

  await search.fill("button");
  await expect.poll(() => nav.getByRole("link").count()).toBeLessThan(initialCount);

  await search.clear();
  await expect.poll(() => nav.getByRole("link").count()).toBe(initialCount);
});
