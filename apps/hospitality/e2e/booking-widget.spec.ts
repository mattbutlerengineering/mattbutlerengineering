import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
// Screenshots saved to e2e/screenshots/{spec}-{state}.png on test run

const VENUE_SLUG = "e2e-test-bistro";
/** WCAG 2.5.8 target-size minimum — the audit's own bar (#4981). */
const MIN_TARGET_SIZE_PX = 44;

/** Asserts every element matching `selector` meets the 44px target-size floor. */
async function expectTargetSizes(page: Page, selector: string): Promise<void> {
  const elements = page.locator(selector);
  const count = await elements.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const box = await elements.nth(i).boundingBox();
    expect(box).not.toBeNull();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(MIN_TARGET_SIZE_PX);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(MIN_TARGET_SIZE_PX);
  }
}

test.describe("Booking Widget — mobile target sizes (#4981)", () => {
  test("party-size and CTA buttons on the first (date-party) screen meet the 44px minimum at 390x844", async ({
    directEntryPage,
  }) => {
    await directEntryPage.setViewportSize({ width: 390, height: 844 });
    await directEntryPage.goto(`book/${VENUE_SLUG}`);
    await expect(directEntryPage.getByRole("group", { name: /party size/i })).toBeVisible();

    await expectTargetSizes(
      directEntryPage,
      '[role="group"][aria-labelledby="party-size-label"] button'
    );
    await expectTargetSizes(directEntryPage, 'button:has-text("Find Available Times")');
  });

  test("the next step is on the first screen of a phone, and covers nothing in use (#15400)", async ({
    directEntryPage,
  }) => {
    await directEntryPage.setViewportSize({ width: 390, height: 844 });
    await directEntryPage.goto(`book/${VENUE_SLUG}`);
    const findTimes = directEntryPage.getByRole("button", { name: "Find Available Times" });
    await expect(findTimes).toBeInViewport({ ratio: 1 });

    // Pinned, it still shows where the keyboard is.
    const shadow = () => findTimes.evaluate((el) => getComputedStyle(el).boxShadow);
    const atRest = await shadow();
    await directEntryPage.keyboard.press("Tab");
    await findTimes.focus();
    await expect.poll(shadow).not.toBe(atRest);

    // Reached by keyboard, a control scrolls clear of the pinned button.
    const partySizes = directEntryPage.getByRole("group", { name: /party size/i });
    const last = partySizes.getByRole("button").last();
    await last.focus();
    await expect(findTimes).toBeInViewport({ ratio: 1 });
    const [button, option] = [await findTimes.boundingBox(), await last.boundingBox()];
    expect(option!.y + option!.height).toBeLessThanOrEqual(button!.y);
  });

  test("time-slot options meet the 44px minimum at 390x844", async ({ directEntryPage }) => {
    await directEntryPage.setViewportSize({ width: 390, height: 844 });
    await directEntryPage.goto(`book/${VENUE_SLUG}`);

    // selectedDate now defaults to today (#4981) — no typing needed. The mock
    // re-dates the slots onto the asked day; late in the day the same-day ones
    // are past, but the one after midnight (05:15Z next day) is always ahead.
    await directEntryPage.getByRole("button", { name: "Find Available Times" }).click();
    await expect(directEntryPage.getByRole("option").first()).toBeVisible();

    await expectTargetSizes(directEntryPage, '[role="option"]');
  });
});

test.describe("Booking Widget demo page", () => {
  test("page loads with heading and description", async ({ directEntryPage }) => {
    await directEntryPage.goto("booking-widget");

    await expect(directEntryPage.getByRole("heading", { name: "Booking Widget" })).toBeVisible();
    await directEntryPage.screenshot({
      path: "e2e/screenshots/booking-widget-loaded.png",
      fullPage: true,
    });
  });

  test("renders Direct Booking Share Kit, QR code, and HTML booking button snippet", async ({
    directEntryPage,
  }) => {
    await directEntryPage.goto("booking-widget");

    const shareKit = directEntryPage.getByTestId("direct-booking-share-kit");
    await expect(shareKit).toBeVisible();
    await expect(directEntryPage.getByTestId("booking-qr-section")).toBeVisible();

    const codeBlock = directEntryPage.getByTestId("embed-code");
    await expect(codeBlock).toBeVisible();

    const codeText = await codeBlock.textContent();
    expect(codeText).toContain("<a");
    expect(codeText).toContain("/v/");
    expect(codeText).toContain('rel="noopener noreferrer"');
    await directEntryPage.screenshot({
      path: "e2e/screenshots/booking-widget-embed.png",
      fullPage: true,
    });
  });

  test("shows branded live preview area", async ({ directEntryPage }) => {
    await directEntryPage.goto("booking-widget");

    const previewArea = directEntryPage.getByText("Branded Live Preview");
    await expect(previewArea).toBeVisible();
  });
});
