import type { Page } from "@playwright/test";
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
// The panel's own bound (FormChatPanel.module.css): 22rem, at most 60dvh.
const CHAT_MAX_PX = 22 * 16;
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
      expect(log.height).toBeLessThanOrEqual(CHAT_MAX_PX);
      expect(log.height).toBeLessThanOrEqual(PHONE.height * 0.6);

      for (const action of form.actions(surface)) {
        await action.scrollIntoViewIfNeeded();
        await expect(action).toBeVisible();
        await expect(action).toBeInViewport();
      }
      await noHorizontalOverflow(page);
    });
  });
}
