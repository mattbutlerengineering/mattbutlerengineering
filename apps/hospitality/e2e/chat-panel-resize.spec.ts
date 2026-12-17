import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";

/**
 * The staff chat panel is resizable (#12618): a separator on its inner edge drags, steps with
 * the arrow keys, jumps with Home and End, resets on double-click, and the width is restored
 * from localStorage. Below 600px the panel keeps its fixed width and has no handle.
 */

const STORAGE_KEY = "mbe-hospitality-chat-width";
const DEFAULT_WIDTH = 400;
const MIN_WIDTH = 320;

async function openChat(page: Page) {
  await page.goto("timeline");
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Chat" });
  await expect(panel).toBeVisible();
  return panel;
}

const widthOf = async (panel: ReturnType<Page["getByRole"]>) =>
  Math.round((await panel.boundingBox())?.width ?? 0);

test.describe("Chat panel resize", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("keeps the 400px default until resized", async ({ mockedPage: page }) => {
    const panel = await openChat(page);
    await expect.poll(() => widthOf(panel)).toBe(DEFAULT_WIDTH);
  });

  test("dragging the handle left widens the panel and stores the width", async ({
    mockedPage: page,
  }) => {
    const panel = await openChat(page);
    const handle = page.getByRole("separator", { name: "Resize panel" });
    const box = await handle.boundingBox();
    if (!box) throw new Error("resize handle has no box");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 100, y, { steps: 5 });
    await page.mouse.up();

    await expect.poll(() => widthOf(panel)).toBe(DEFAULT_WIDTH + 100);
    expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe("500");
  });

  test("arrow keys step 16px, Home and End jump to the limits, double-click resets", async ({
    mockedPage: page,
  }) => {
    const panel = await openChat(page);
    const handle = page.getByRole("separator", { name: "Resize panel" });
    await handle.focus();

    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => widthOf(panel)).toBe(DEFAULT_WIDTH + 16);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => widthOf(panel)).toBe(DEFAULT_WIDTH - 16);

    await page.keyboard.press("Home");
    await expect.poll(() => widthOf(panel)).toBe(MIN_WIDTH);
    await page.keyboard.press("End");
    await expect.poll(() => widthOf(panel)).toBe(720);

    await handle.dblclick();
    await expect.poll(() => widthOf(panel)).toBe(DEFAULT_WIDTH);
    expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBeNull();
  });

  test("restores the stored width when the panel opens", async ({ mockedPage: page }) => {
    await page.addInitScript((key) => localStorage.setItem(key, "560"), STORAGE_KEY);
    const panel = await openChat(page);
    await expect.poll(() => widthOf(panel)).toBe(560);
  });
});

test.describe("Chat panel resize on a phone", () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test("has no handle and ignores a stored width", async ({ mockedPage: page }) => {
    await page.addInitScript((key) => localStorage.setItem(key, "560"), STORAGE_KEY);
    const panel = await openChat(page);
    await expect(page.getByRole("separator", { name: "Resize panel" })).toHaveCount(0);
    await expect.poll(() => widthOf(panel)).toBe(375 - 48);
  });
});
