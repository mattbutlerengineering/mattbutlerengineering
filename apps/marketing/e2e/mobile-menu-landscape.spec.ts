import { test, expect } from "@playwright/test";

/**
 * A landscape phone (667×375) is shorter than the open menu. The bar is
 * sticky, so scrolling the page keeps the top pinned and the last
 * Engineering links stay below the fold until the document ends. The menu
 * panel has to scroll itself.
 */
test.describe("mobile menu in landscape", () => {
  test.use({
    viewport: { width: 667, height: 375 },
    isMobile: true,
    hasTouch: true,
  });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("mbe-theme-preference", "light");
    });
    await page.emulateMedia({ colorScheme: "light" });
  });

  test("the last Engineering link scrolls into view inside the menu", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "This site ships itself." })).toBeVisible();

    await page.getByRole("button", { name: "Open menu" }).click();
    const close = page.getByRole("button", { name: "Close menu" });
    const menuId = await close.getAttribute("aria-controls");
    const panel = page.locator(`[id="${menuId}"]`);
    const link = panel.getByRole("link", { name: "Observability" });

    const before = await link.boundingBox();
    expect(before).not.toBeNull();
    expect(before!.y + before!.height).toBeGreaterThan(375);

    await panel.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });

    const after = await link.boundingBox();
    expect(after).not.toBeNull();
    expect(after!.y).toBeGreaterThanOrEqual(0);
    expect(after!.y + after!.height).toBeLessThanOrEqual(375);
    // Reaching the link must not depend on scrolling the page to its end.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
    await expect(panel).toHaveCount(0);
  });
});

test.describe("desktop navigation", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("Engineering dropdown still opens, moves focus, and closes on Escape", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "This site ships itself." })).toBeVisible();

    const nav = page.getByRole("navigation", { name: "Global navigation" });
    const trigger = nav.getByRole("button", { name: "Engineering" });
    await trigger.click();
    const metrics = nav.getByRole("link", { name: "Metrics", exact: true });
    await expect(metrics).toBeVisible();

    await page.keyboard.press("ArrowDown");
    await expect(metrics).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
});
