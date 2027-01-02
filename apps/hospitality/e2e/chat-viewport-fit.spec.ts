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

      // On a phone the buttons sit below the field, so the hint has the full width (#15355).
      const field = (await input.boundingBox())!;
      const send = (await page.getByRole("button", { name: "Send", exact: true }).boundingBox())!;
      expect(send.y >= field.y + field.height).toBe(viewport.width < 640);
    });
  }

  for (const viewport of [VIEWPORTS[0]!, VIEWPORTS[2]!]) {
    test(`the page says Chat once and keeps the status at ${viewport.width}px (#15745)`, async ({
      mockedPage: page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto("chat");
      await expect(page.getByRole("textbox", { name: "Chat input" })).toBeVisible();
      // By text, not by heading: the panel's own title is not a heading. Two: breadcrumb and title.
      await expect(page.getByRole("main").getByText("Chat", { exact: true })).toHaveCount(2);
      await expect(page.getByText("Ready", { exact: true })).toBeVisible();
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

  test("the 375px drawer header keeps icon, title, status, and close button unclipped", async ({
    mockedPage: page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("timeline");
    await page.getByRole("button", { name: "Chat panel", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Chat" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId("resource-sticker-chat")).toHaveCount(1);

    const metrics = await drawer.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const closeBtn = el.querySelector('button[aria-label="Close"]');
      const closeBox = closeBtn?.getBoundingClientRect();
      return {
        drawerOverflow: el.scrollWidth - el.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        closeVisible: Boolean(
          closeBox && closeBox.left >= box.left && closeBox.right <= box.right + 1
        ),
      };
    });
    expect(metrics).toEqual({ drawerOverflow: 0, pageOverflow: 0, closeVisible: true });
  });

  test("toggling incognito keeps the matching chat icon and shows Incognito state", async ({
    mockedPage: page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("timeline");
    await page.getByRole("button", { name: "Chat panel", exact: true }).click();
    const drawer = page.getByRole("complementary", { name: "Chat" });
    await expect(drawer.getByTestId("resource-sticker-chat")).toHaveCount(1);

    await drawer.getByRole("button", { name: "Incognito" }).click();
    await expect(drawer.getByTestId("resource-sticker-chat")).toHaveCount(1);
    await expect(drawer.getByRole("button", { name: "Incognito" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    // Header status span + toggle button both read exact "Incognito".
    await expect(drawer.getByText("Incognito", { exact: true })).toHaveCount(2);
  });

  test("runs zero continuous animations under prefers-reduced-motion: reduce", async ({
    mockedPage: page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("chat");
    await expect(page.getByRole("textbox", { name: "Chat input" })).toBeVisible();
    const pageInfinite = await page.evaluate(
      () =>
        document.getAnimations().filter((a) => a.effect?.getTiming().iterations === Infinity).length
    );
    expect(pageInfinite).toBe(0);

    await page.goto("timeline");
    await page.getByRole("button", { name: "Chat panel", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "Chat" })).toBeVisible();
    const drawerInfinite = await page.evaluate(
      () =>
        document.getAnimations().filter((a) => a.effect?.getTiming().iterations === Infinity).length
    );
    expect(drawerInfinite).toBe(0);
  });
});
