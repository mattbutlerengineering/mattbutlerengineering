import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * 375×812 light-mode demos. Confirmed on the live site:
 * Hover Card's User Profile and Data Preview panels opened left of the
 * viewport (x≈-24 and x≈-40) and clipped their text. Navigation Menu's
 * Basic and Grouped triggers needed two clicks: hover opened the menu and
 * the click that followed toggled it shut.
 */

const THEME_KEY = "mbe-theme-preference";
const VIEWPORT = { width: 375, height: 812 };

async function openDemo(page: Page, path: string, width: number, height: number) {
  await page.addInitScript((key) => {
    localStorage.setItem(key, "light");
    localStorage.setItem(
      "rialto-cookie-consent",
      JSON.stringify({
        consented: true,
        preferences: { essential: true, analytics: true, functional: true, marketing: true },
      })
    );
  }, THEME_KEY);
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.evaluate(() => document.fonts.ready);
}

async function box(locator: Locator) {
  const value = await locator.boundingBox();
  expect(value).not.toBeNull();
  return value!;
}

function expectFullyInside(
  target: { x: number; width: number },
  viewportWidth: number,
  margin: number
) {
  expect(target.x).toBeGreaterThanOrEqual(margin);
  expect(target.x + target.width).toBeLessThanOrEqual(viewportWidth - margin + 1);
}

test.describe("hover card stays inside a 375px viewport", () => {
  test.use({ viewport: VIEWPORT });

  test("profile and data preview cards shift on screen, and other placements stay put", async ({
    page,
  }) => {
    await openDemo(page, "components/hover-card", VIEWPORT.width, VIEWPORT.height);

    // The open card repeats the name. The trigger is the first node.
    const profile = page.getByText("Charles Leclerc", { exact: true }).first();
    await profile.hover();
    const profileCard = page.getByRole("dialog");
    await expect(profileCard).toBeVisible();
    expectFullyInside(await box(profileCard), VIEWPORT.width, 7);
    expectFullyInside(await box(profileCard.getByText("Lead Driver")), VIEWPORT.width, 7);

    await page.getByRole("heading", { name: "Hover Card" }).hover();
    await expect(profileCard).toBeHidden();

    const lap = page.getByText("1:25.410", { exact: true }).first();
    await lap.hover();
    const lapCard = page.getByRole("dialog");
    await expect(lapCard).toBeVisible();
    expectFullyInside(await box(lapCard), VIEWPORT.width, 7);
    expectFullyInside(await box(lapCard.getByText("Lap 14 — Sector Breakdown")), VIEWPORT.width, 7);
    expectFullyInside(await box(lapCard.getByText("28.412")), VIEWPORT.width, 7);

    await page.getByRole("button", { name: "Top placement" }).hover();
    const topCard = page.getByRole("dialog");
    await expect(topCard).toBeVisible();
    expectFullyInside(await box(topCard), VIEWPORT.width, 7);
    expectFullyInside(await box(topCard.getByText("Industrial Designer")), VIEWPORT.width, 7);

    await page.getByRole("button", { name: "Short delay (200ms)" }).hover();
    const delayCard = page.getByRole("dialog");
    await expect(delayCard).toBeVisible();
    expectFullyInside(await box(delayCard), VIEWPORT.width, 7);
  });
});

test.describe("hover card stays centred when it already fits", () => {
  test.use({ viewport: { width: 1280, height: 812 } });

  test("a wide viewport does not shove the profile card to the margin", async ({ page }) => {
    await openDemo(page, "components/hover-card", 1280, 812);
    const profile = page.getByText("Charles Leclerc", { exact: true }).first();
    await profile.hover();
    const card = page.getByRole("dialog");
    await expect(card).toBeVisible();
    const triggerBox = await box(profile);
    const cardBox = await box(card);
    const triggerCenter = triggerBox.x + triggerBox.width / 2;
    const cardCenter = cardBox.x + cardBox.width / 2;
    expect(Math.abs(cardCenter - triggerCenter)).toBeLessThanOrEqual(2);
    expectFullyInside(cardBox, 1280, 7);
  });
});

test.describe("navigation menu click toggles after hover", () => {
  test.use({ viewport: VIEWPORT });

  test("one click opens Basic and Grouped menus, the next click closes them", async ({ page }) => {
    await openDemo(page, "components/navigation-menu", VIEWPORT.width, VIEWPORT.height);
    const heading = page.getByRole("heading", { name: "Navigation Menu" });
    const basic = page.getByRole("navigation", { name: "Basic navigation" });
    const grouped = page.getByRole("navigation", { name: "Grouped dropdown navigation" });

    for (const trigger of [
      basic.getByRole("button", { name: "Telemetry" }),
      basic.getByRole("button", { name: "Configuration" }),
      grouped.getByRole("button", { name: "Components" }),
      grouped.getByRole("button", { name: "Resources" }),
    ]) {
      await trigger.hover();
      await expect(trigger).toHaveAttribute("aria-expanded", "true");

      await trigger.click();
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await page.waitForTimeout(400);
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("menu")).toBeVisible();

      await trigger.click();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await page.waitForTimeout(400);
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("menu")).toHaveCount(0);

      await heading.hover();
    }

    const telemetry = basic.getByRole("button", { name: "Telemetry" });
    await telemetry.focus();
    await expect(telemetry).toHaveAttribute("aria-expanded", "true");
    await telemetry.press("Enter");
    await expect(telemetry).toHaveAttribute("aria-expanded", "false");
    await page.waitForTimeout(300);
    await expect(telemetry).toHaveAttribute("aria-expanded", "false");
    await telemetry.press(" ");
    await expect(telemetry).toHaveAttribute("aria-expanded", "true");
    await telemetry.press(" ");
    await expect(telemetry).toHaveAttribute("aria-expanded", "false");
  });
});
