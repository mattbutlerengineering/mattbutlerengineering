import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";

async function openChat(page: Page) {
  // Docked sidecar renders as complementary at >=1024px and modal dialog below 1024px.
  const drawer = page
    .getByRole("complementary", { name: "Chat" })
    .or(page.getByRole("dialog", { name: "Chat" }));
  const chatButton = page.getByRole("button", { name: "Chat", exact: true });
  await expect(chatButton).toBeVisible();
  // #13633 persists chatOpen across reloads; only click to open when collapsed.
  if ((await chatButton.getAttribute("aria-expanded")) !== "true") {
    await chatButton.click();
  }
  await expect(drawer).toBeVisible();
  return drawer;
}

test("resize the staff chat with a pointer and keyboard and restore the saved width", async ({
  mockedPage: page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("timeline");
  const drawer = await openChat(page);
  const handle = drawer.getByRole("separator", { name: "Resize chat" });
  await expect(drawer).toHaveCSS("width", "400px");
  await handle.hover();
  const bounds = await handle.boundingBox();
  if (!bounds) throw new Error("Chat resize handle is missing");
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 - 120, bounds.y + bounds.height / 2);
  await page.mouse.up();
  await expect(drawer).toHaveCSS("width", "520px");

  await handle.press("ArrowLeft");
  await expect(handle).toHaveAttribute("aria-valuenow", "536");
  await handle.press("Home");
  await expect(drawer).toHaveCSS("width", "320px");
  await handle.press("End");
  await expect(drawer).toHaveCSS("width", "720px");

  await page.reload();
  await openChat(page);
  await expect(drawer).toHaveCSS("width", "720px");
  await page.setViewportSize({ width: 800, height: 800 });
  await expect(drawer).toHaveCSS("width", "480px");
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(handle).toHaveCount(0);
  await expect(drawer).toHaveCSS("width", "327px");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(drawer).toHaveCSS("width", "720px");

  await handle.dblclick();
  await expect(drawer).toHaveCSS("width", "400px");
  await page.reload();
  await openChat(page);
  await expect(drawer).toHaveCSS("width", "400px");
});
