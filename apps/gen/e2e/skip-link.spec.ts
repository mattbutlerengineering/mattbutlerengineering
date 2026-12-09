import { test, expect } from "@playwright/test";

test.describe("Skip link", () => {
  test.use({ viewport: { width: 768, height: 1024 }, colorScheme: "dark" });

  test("first Tab is the skip link, and Enter moves focus into main", async ({ page }) => {
    await page.goto("");
    // The shell hydrates after the document is interactive. Tab before that
    // misses the skip link.
    await page.getByRole("button", { name: "Try Gen" }).waitFor();
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();

    await page.keyboard.press("Enter");

    const main = page.locator("main#main-content");
    await expect(main).toBeFocused();
    await expect(page.locator("body")).not.toBeFocused();

    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Try Gen" })).toBeFocused();
  });
});
