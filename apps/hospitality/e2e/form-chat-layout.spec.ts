import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { FORMS, chatRegion, chatToggle } from "./form-chat-forms.js";

/**
 * chat-fills-forms M3: where the chat sits next to each staff form in `FORMS`. Geometry only
 * (bounding boxes, visibility, scroll size), never screenshots, so nothing here depends on the
 * machine's font rendering. No model is called: the chat is opened and left idle. Reduced motion
 * is emulated so the Drawer's spring slide-in (rialto's `useMotionPreset` drops springs under
 * `prefers-reduced-motion`) is a single frame and boxes can be read as soon as they are visible.
 */

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 375, height: 812 };
const TABLET = { width: 768, height: 1024 };
// The panel's own bound above a form (FormChatPanel.module.css).
const CHAT_MAX_VIEWPORT_SHARE = 0.75;
const DESKTOP_CASE = {
  beside: "chat and form sit side by side, and the form is wider with the chat on",
  above: "chat sits above the fields it fills",
};

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** How much of the chat log is hidden until scrolled. */
const hiddenLog = (log: Locator) => log.evaluate((el) => el.scrollHeight - el.clientHeight);

for (const form of FORMS) {
  test.describe(`Chat layout: ${form.name}`, () => {
    test.beforeEach(async ({ mockedPage: page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
    });

    test("chat off: no chat region and the form is as it is today", async ({
      mockedPage: page,
    }) => {
      await page.setViewportSize(DESKTOP);
      const surface = await form.open(page);
      await expect(chatToggle(page)).toBeVisible();
      await expect(chatToggle(page)).toHaveAttribute("aria-pressed", "false");
      await expect(chatRegion(page)).toHaveCount(0);
      await expect(form.firstField(surface)).toBeVisible();
    });

    test(`desktop: ${DESKTOP_CASE[form.chat]}`, async ({ mockedPage: page }) => {
      await page.setViewportSize(DESKTOP);
      const surface = await form.open(page);
      const widthOff = (await surface.boundingBox())!.width;

      await chatToggle(page).click();
      await expect(chatRegion(page)).toBeVisible();
      await expect(chatRegion(page).getByRole("group", { name: "Chat" })).toBeVisible();

      const chat = (await chatRegion(page).boundingBox())!;
      const field = (await form.firstField(surface).boundingBox())!;
      if (form.chat === "above") {
        expect(chat.y + chat.height).toBeLessThanOrEqual(field.y + 1);
      } else {
        // Side by side: the chat ends before the field's column starts, and it does not start
        // below the field (a stacked layout would put the field under the whole chat).
        expect(chat.x + chat.width).toBeLessThanOrEqual(field.x + 1);
        expect(chat.y).toBeLessThan(field.y + field.height);

        // Polled: the surface widens when the chat opens, in the same frame or the next.
        await expect
          .poll(async () => (await surface.boundingBox())?.width ?? 0)
          .toBeGreaterThan(widthOff);
      }
      await noHorizontalOverflow(page);
    });

    test("phone: the chat sits above the form, stays bounded, and Save and Cancel stay reachable", async ({
      mockedPage: page,
    }) => {
      await page.setViewportSize(PHONE);
      const surface = await form.open(page);
      await chatToggle(page).click();
      await expect(chatRegion(page).getByRole("group", { name: "Chat" })).toBeVisible();

      const chat = (await chatRegion(page).boundingBox())!;
      const log = (await chatRegion(page).getByRole("group", { name: "Chat" }).boundingBox())!;
      const field = (await form.firstField(surface).boundingBox())!;
      expect(chat.y).toBeLessThan(field.y);
      expect(log.height).toBeLessThanOrEqual(PHONE.height * CHAT_MAX_VIEWPORT_SHARE);

      for (const action of form.actions(surface)) {
        await action.scrollIntoViewIfNeeded();
        await expect(action).toBeVisible();
        await expect(action).toBeInViewport();
      }
      await noHorizontalOverflow(page);
    });

    // One test for the three widths: resizing keeps the chat open, and costs CI one page load.
    test("the empty chat shows its whole welcome under one title at every width (#15810)", async ({
      mockedPage: page,
    }) => {
      await page.setViewportSize(DESKTOP);
      await form.open(page);
      await chatToggle(page).click();
      const log = chatRegion(page).getByRole("group", { name: "Chat" });
      await expect(log).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(chatRegion(page).getByText("Fill this form by chat")).toHaveCount(1);
      await expect(chatRegion(page).getByText("Chat", { exact: true })).toHaveCount(0);

      for (const viewport of [DESKTOP, TABLET, PHONE]) {
        await page.setViewportSize(viewport);
        await expect
          .poll(() => hiddenLog(log), { message: `hidden at ${viewport.width}px` })
          .toBeLessThanOrEqual(0);
      }
    });
  });
}

test("beside a long form, the chat stays in view and its log scrolls on its own (#15810)", async ({
  mockedPage: page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/gen/form-fill", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body: JSON.stringify({ type: "text", content: "One more line.\n\n".repeat(60) }) + "\n",
    })
  );
  await page.setViewportSize({ width: 1280, height: 640 });
  const form = FORMS.find(({ id }) => id === "newReservation")!;
  const surface = await form.open(page);
  await chatToggle(page).click();
  const input = chatRegion(page).getByRole("textbox", { name: "Chat input" });
  await input.fill("Tell me everything");
  await input.press("Enter");
  const log = chatRegion(page).getByRole("group", { name: "Chat" });
  await expect(log).toContainText("One more line.");
  await expect.poll(() => hiddenLog(log)).toBeGreaterThan(0);

  const field = form.firstField(surface);
  const fieldTop = (await field.boundingBox())!.y;
  await field.hover();
  await page.mouse.wheel(0, 2000);
  await expect.poll(async () => (await field.boundingBox())!.y).toBeLessThan(fieldTop);
  await expect(input).toBeInViewport({ ratio: 1 });
  await expect(chatRegion(page).getByText("Fill this form by chat")).toBeInViewport({ ratio: 1 });
});
