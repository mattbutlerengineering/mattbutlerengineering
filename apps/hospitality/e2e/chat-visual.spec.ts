import { test as base, expect, type Page } from "@playwright/test";
import { mockApi } from "./api-mocks.js";
import { loadRecording, routeChatStream } from "./fixtures/chat-stream/harness.js";
import { pinClock } from "./helpers/pin-clock.js";
import { VISUAL_FIXED_NOW, VISUAL_TIME_ZONE } from "./helpers/scenario-clock.js";
import { prepareVisualCapture, routeFrozenFonts } from "./helpers/visual-capture.js";

/**
 * Visual baselines for the scripted chat turns (#11916): the six recordings of the
 * scripted-stream harness (#11915), each at a phone and a desktop width, on the full-page chat.
 * No model and no network: `routeChatStream` answers the agent endpoint, `mockedPage` the rest.
 *
 * Belongs to playwright.visual.config.ts (Linux-only baselines, run by apps-visual.yml next to
 * visual.spec.ts); the base config ignores it. Baselines are not tracked: see
 * scripts/visual-baselines.mjs. The non-visual output checks live in
 * e2e/fixtures/chat-stream/chat-stream.test.tsx.
 */

const FIXED_NOW = VISUAL_FIXED_NOW;

const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 720 },
] as const;

// Pin browser and Node-side mockApi clocks before mockedPage's initial navigation,
// including the resized chat drawer test.
const test = base.extend<{ mockedPage: Page }>({
  page: async ({ page }, use) => {
    await pinClock(page, FIXED_NOW);
    await routeFrozenFonts(page);
    await use(page);
  },
  mockedPage: async ({ page }, use) => {
    await mockApi(page, { now: FIXED_NOW, timeZone: VISUAL_TIME_ZONE });
    await page.goto("");
    await use(page);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  },
});

/** One turn per recording, and what must be on screen before the capture. */
const TURNS: ReadonlyArray<{
  recording: string;
  settled: (page: Page) => Promise<void>;
}> = [
  {
    recording: "streaming-text",
    settled: (page) => expect(page.getByText("Tonight you have 42 covers booked.")).toBeVisible(),
  },
  {
    recording: "form-fill-result",
    settled: (page) =>
      expect(
        page.getByRole("region", { name: "Tonight's changes" }).getByText("Ines Alvarez")
      ).toBeVisible(),
  },
  {
    recording: "approval-request",
    settled: (page) => expect(page.getByRole("button", { name: "Confirm action" })).toBeVisible(),
  },
  {
    recording: "tool-error",
    settled: (page) => expect(page.getByText("That did not go through.")).toBeVisible(),
  },
  {
    recording: "refused-action",
    settled: (page) =>
      expect(page.getByRole("alert").filter({ hasText: "chat is not allowed" })).toBeVisible(),
  },
  {
    recording: "network-drop",
    settled: (page) => expect(page.getByRole("button", { name: "Try again" })).toBeVisible(),
  },
];

test.describe("Chat scripted turns, visual", () => {
  for (const { recording, settled } of TURNS) {
    for (const { width, height } of VIEWPORTS) {
      test(`${recording} @ ${width}x${height}`, async ({ mockedPage: page }) => {
        await routeChatStream(page, [loadRecording(recording)]);
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.goto("chat");
        const input = page.getByRole("textbox", { name: "Chat input" });
        await input.fill("How is tonight?");
        await input.press("Enter");
        await settled(page);
        await page.evaluate(() => document.fonts.ready);
        await prepareVisualCapture(page, { route: "chat", viewport: { width, height } });
        await expect(page).toHaveScreenshot(`chat-${recording}@${width}x${height}.png`, {
          fullPage: true,
          timeout: 15_000,
        });
      });
    }
  }
});

test("resized staff chat drawer and resize handle", async ({ mockedPage: page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("timeline");
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Chat" });
  await drawer.getByRole("separator", { name: "Resize chat" }).press("End");
  await expect(drawer).toHaveCSS("width", "720px");
  await page.evaluate(() => document.fonts.ready);
  await prepareVisualCapture(page, { route: "timeline", viewport: { width: 1280, height: 720 } });
  await expect(drawer).toHaveScreenshot("chat-drawer-resized@1280x720.png");
});
