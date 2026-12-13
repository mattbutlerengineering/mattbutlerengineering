import type { Locator } from "@playwright/test";
import { test, expect } from "./fixtures.js";

/**
 * The full-page chat fits the viewport (#11339): the page sits under the breadcrumb bar inside the
 * dashboard's scrolling `<main>`, so it must take the height that is left, not all of it. The
 * composer has to be on screen without scrolling.
 */

const VIEWPORTS = [
  { width: 375, height: 800 },
  { width: 375, height: 667 },
  { width: 1280, height: 800 },
];

/** How far the composer ends below the viewport, and how far `<main>` can scroll. */
const fit = (input: Locator) =>
  input.evaluate((el) => {
    const main = el.closest("main")!;
    return {
      inputBelowViewport: Math.max(
        0,
        Math.ceil(el.getBoundingClientRect().bottom - window.innerHeight)
      ),
      mainOverflow: main.scrollHeight - main.clientHeight,
    };
  });

const FITS = { inputBelowViewport: 0, mainOverflow: 0 };

test.describe("Chat page viewport fit", () => {
  for (const viewport of VIEWPORTS) {
    test(`the composer is on screen at ${viewport.width}x${viewport.height}`, async ({
      mockedPage: page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto("chat");
      const input = page.getByRole("textbox", { name: "Chat input" });
      await expect(input).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      await expect.poll(() => fit(input)).toEqual(FITS);
    });
  }

  test("a long reply scrolls in the log, not the page", async ({ mockedPage: page }) => {
    await page.route("**/api/gen/agent", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/x-ndjson",
        body: JSON.stringify({ type: "text", content: "One more line.\n\n".repeat(60) }) + "\n",
      })
    );
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("chat");
    const input = page.getByRole("textbox", { name: "Chat input" });
    await input.fill("Tell me everything");
    await input.press("Enter");
    await expect(page.getByRole("group", { name: "Chat" })).toContainText("One more line.");

    await expect.poll(() => fit(input)).toEqual(FITS);
  });
});
