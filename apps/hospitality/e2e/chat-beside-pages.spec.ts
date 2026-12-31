import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";

/**
 * The docked chat takes 400px of the window without changing the window's width, so a page that
 * picks its columns by window width is cut off beside it (#14876). Every page here has to fit the
 * room that is left.
 */
test.describe.configure({ mode: "parallel" });

const PAGES = [
  { path: "timeline", heading: "Timeline", loaded: "Covers" },
  { path: "dashboard", heading: "Dashboard", loaded: "Live Activity" },
  { path: "reservations", heading: "Reservations", loaded: "Alice Johnson" },
  { path: "guests", heading: "Guests", loaded: "Alice Johnson" },
  { path: "help", heading: "Help", loaded: "How availability works" },
  { path: "settings?section=booking", heading: "Settings", loaded: "Venue theme" },
  { path: "booking-widget", heading: "Booking Widget", loaded: "Copy link" },
];

async function openBesideChat(page: Page, { path, heading, loaded }: (typeof PAGES)[number]) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  // The page's own data, not the skeletons in its place.
  await expect(page.getByRole("main").getByText(loaded).first()).toBeVisible();
  await page.getByRole("button", { name: "Chat panel", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Chat" })).toHaveCSS("width", "400px");
}

/** How far content runs past its box: sideways scroll for `<main>`, a clipped label for a button. */
const cutOff = (box: Locator) => box.evaluate((el) => el.scrollWidth - el.clientWidth);

/** Availability pages show their own menu in the sidebar, so the chat is opened before the visit. */
async function visitWithChatOpen(page: Page, path: string) {
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("hospitality-chat-open", "true"));
  await page.goto(path);
  await expect(page.getByRole("complementary", { name: "Chat" })).toHaveCSS("width", "400px");
}

for (const width of [1024, 1280]) {
  for (const target of PAGES) {
    test(`${target.path} fits beside the open chat at ${width}px`, async ({ mockedPage: page }) => {
      await page.setViewportSize({ width, height: 800 });
      await openBesideChat(page, target);
      await expect.poll(() => cutOff(page.getByRole("main"))).toBeLessThanOrEqual(0);
    });
  }
}

test("the share kit's link keeps a readable width beside the chat", async ({
  mockedPage: page,
}) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await openBesideChat(page, {
    path: "booking-widget",
    heading: "Booking Widget",
    loaded: "Copy link",
  });
  const copyLink = page.getByRole("button", { name: "Copy link" });
  await expect.poll(() => cutOff(copyLink)).toBeLessThanOrEqual(0);
});

test("the Settings form keeps its width beside the widest chat", async ({ mockedPage: page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openBesideChat(page, {
    path: "settings?section=assistant",
    heading: "Settings",
    loaded: "Chat memory",
  });
  await page.getByRole("separator", { name: "Resize chat" }).press("End");
  await expect(page.getByRole("complementary", { name: "Chat" })).toHaveCSS("width", "720px");

  const saveNote = page.getByRole("button", { name: "Save note" });
  await expect.poll(() => cutOff(saveNote)).toBeLessThanOrEqual(0);
});

test("the weekly schedule buttons wrap beside the chat", async ({ mockedPage: page }) => {
  await visitWithChatOpen(page, "availability/schedules");
  await expect(page.getByRole("button", { name: "New alternate schedule" })).toBeVisible();
  await expect.poll(() => cutOff(page.getByRole("main"))).toBeLessThanOrEqual(0);
});

test("the floor plan editor keeps a usable plan beside the chat", async ({ mockedPage: page }) => {
  await visitWithChatOpen(page, "availability/floor-plans/fp_e2e_001");
  const plan = page.getByTestId("floor-plan-canvas-wrapper");
  await expect(plan).toBeVisible();
  await expect.poll(() => plan.evaluate((el) => el.clientWidth)).toBeGreaterThan(280);
});
