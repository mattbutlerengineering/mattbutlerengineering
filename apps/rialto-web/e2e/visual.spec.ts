/**
 * Visual Regression Tests
 *
 * Screenshots each component section on the /visual-test harness page.
 * Baselines are not tracked: CI captures them on main and plants them in
 * e2e/screenshots/ on a PR (scripts/visual-baselines.mjs).
 */

import type { BrowserContext, Page } from "@playwright/test";
import { test, expect } from "@playwright/test";
import { routeFrozenFonts } from "./support/frozen-fonts";

/* ── Light mode sections ───────────────────────── */

const lightSections = [
  "button-variants",
  "button-sizes",
  "input-states",
  "textarea-states",
  "numberinput-states",
  "select-states",
  "toggle-states",
  "checkbox-states",
  "segmentedcontrol-default",
  "slider-states",
  "tabs-default",
  "accordion-default",
  "card-variants",
  "alert-variants",
  "banner-variants",
  "badge-variants",
  "tag-variants",
  "avatar-variants",
  "avatargroup-default",
  "table-default",
  "table-empty",
  "datalist-default",
  "progress-states",
  "meter-variants",
  "skeleton-variants",
  "steps-default",
  "breadcrumb-default",
  "emptystate-default",
  "emptystate-first-use",
  "emptystate-cleared",
  "emptystate-error",
  "emptystate-no-permission",
  "emptystate-offline",
  "emptystate-gallery",
  "stat-variants",
  "tooltip-default",
  "pagination-default",
  "dialog-open",
  "drawer-open",
  "tape-chart-default",
  "tape-chart-stress",
  "tape-chart-overlaps",
] as const;

/* ── Dark mode sections ────────────────────────── */

const darkSections = [
  "dark-buttons",
  "dark-inputs",
  "dark-alerts",
  "dark-toggles",
  "dark-badges",
  "dark-cards",
  "dark-banner",
  "dark-avatar",
  "dark-tape-chart",
  "dark-emptystate-first-use",
  "dark-emptystate-no-results",
  "dark-emptystate-cleared",
  "dark-emptystate-error",
  "dark-emptystate-no-permission",
] as const;

/* ── Shared /visual-test harness (loaded once, ADR-074) ── */

test.describe("visual-test harness", () => {
  let context: BrowserContext;
  let sharedPage: Page;

  test.beforeAll(async ({ browser, baseURL }) => {
    context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 720 },
      reducedMotion: "reduce",
      timezoneId: "UTC",
    });
    sharedPage = await context.newPage();
    // Fonts come from the repo, never from Google (#11434).
    const missingFonts = await routeFrozenFonts(sharedPage);
    await sharedPage.goto("visual-test", { waitUntil: "domcontentloaded" });
    await expect(sharedPage.getByTestId(lightSections[0])).toBeVisible();
    await sharedPage.evaluate(() => document.fonts.ready);
    expect(missingFonts, "font requests with no frozen copy").toEqual([]);
  });

  test.afterAll(async () => {
    await context?.close();
  });

  const overlaySections: Readonly<Record<string, { trigger: string; dialogName: string }>> = {
    "dialog-open": { trigger: "Open dialog", dialogName: "Confirm Action" },
    "drawer-open": { trigger: "Open drawer", dialogName: "Settings" },
  };

  for (const id of lightSections) {
    test(`light / ${id}`, async () => {
      const overlay = overlaySections[id];
      if (overlay) {
        await sharedPage.getByRole("button", { name: overlay.trigger }).click();
        const dialog = sharedPage.getByRole("dialog", { name: overlay.dialogName });
        await expect(dialog).toBeVisible();
        try {
          await expect(dialog).toHaveScreenshot(`light-${id}.png`, {
            timeout: 15_000,
          });
        } finally {
          await sharedPage.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
        }
        return;
      }
      const section = sharedPage.getByTestId(id);
      await expect(section).toHaveScreenshot(`light-${id}.png`, {
        timeout: 15_000,
      });
    });
  }

  for (const id of darkSections) {
    test(`dark / ${id}`, async () => {
      const section = sharedPage.getByTestId(id);
      await expect(section).toHaveScreenshot(`dark-${id}.png`, {
        timeout: 15_000,
      });
    });
  }
});

/* ── Neon Sign shape gallery (own route) ───────── */

/**
 * The NeonSign page is its own route, not a /visual-test section. The Shapes
 * section is the capture target: every shape, lit and closed, is static once
 * motion is reduced. Reduced motion is emulated (alongside the colour scheme)
 * so the strike and breathe animations never start, and fonts are awaited so
 * the tube lettering is measured against the real face. The Service Day Replay
 * section is deliberately not captured — it animates through phases.
 *
 * `colorScheme` drives `data-theme` (same pipeline a11y-pages.spec.ts relies
 * on); the attribute is asserted so the dark arm cannot silently shoot light.
 */
test.describe("neon sign shapes", () => {
  // Tall enough to hold the whole gallery (seven shapes, lit + closed, with
  // captions) so the element is never scrolled or clipped by the viewport.
  test.use({ viewport: { width: 1280, height: 2400 } });

  let missingFonts: readonly string[] = [];

  test.beforeEach(async ({ page }) => {
    missingFonts = await routeFrozenFonts(page);
  });

  test.afterEach(() => {
    expect(missingFonts, "font requests with no frozen copy").toEqual([]);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`${scheme} / neon-sign-shapes`, async ({ page }) => {
      await page.addInitScript(() => {
        window.localStorage.setItem(
          "rialto-cookie-consent",
          JSON.stringify({
            consented: true,
            preferences: { essential: true, analytics: true, functional: true, marketing: true },
          })
        );
      });
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme: scheme });
      await page.goto("components/neon-sign", { waitUntil: "domcontentloaded" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
      await expect(page.getByTestId("neon-sign-shapes")).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      // Hide fixed/sticky chrome (GlobalNav, floating controls). The viewport
      // above fits the gallery so Playwright never scrolls, but a sticky bar
      // still paints over the top of the element at scroll 0. Hiding keeps
      // layout intact (visibility, not display), so nothing reflows.
      await page.evaluate(() => {
        for (const el of document.querySelectorAll<HTMLElement>("body *")) {
          const { position } = getComputedStyle(el);
          if (position === "fixed" || position === "sticky") el.style.visibility = "hidden";
        }
      });

      const shapes = page.getByTestId("neon-sign-shapes");
      await expect(shapes).toHaveScreenshot(`${scheme}-neon-sign-shapes.png`, {
        timeout: 15_000,
      });
    });
  }
});

/* ── Telemetry HUD (own route) ─────────────────── */

/**
 * The HUD is its own route, not a section of the /visual-test harness, so it
 * needs its own navigation. `?frozen=1` pins the feed to a single deterministic
 * frame — without it the values, the ticker, and the active-zone marker all
 * move between runs and no baseline could ever match.
 *
 * Both vibes are captured: the diff between them IS the feature, so a change
 * that quietly flattens one into the other should fail a baseline.
 */
test.describe("telemetry HUD", () => {
  // Tall enough to hold the whole HUD without scrolling. Playwright scrolls an
  // element into view before screenshotting it. The display controls are
  // anchored over the top of the page at rest, so a short viewport would
  // scroll the HUD up under them and into the frame. Fitting the element
  // removes that scroll.
  test.use({ viewport: { width: 1280, height: 1000 } });

  let missingFonts: readonly string[] = [];

  test.beforeEach(async ({ page }) => {
    missingFonts = await routeFrozenFonts(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Pre-consent: the cookie banner is `position: fixed` and paints over the
    // bottom of the HUD, so without this the baselines capture the banner
    // instead of the event ticker — and any future change to its copy would
    // break these screenshots for reasons that have nothing to do with the
    // HUD. Same pattern as demo-nav.spec.ts.
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "rialto-cookie-consent",
        JSON.stringify({
          consented: true,
          preferences: { essential: true, analytics: true, functional: true, marketing: true },
        })
      );
    });
    await page.goto("demos/telemetry?frozen=1", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-feed-state]")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
  });

  test.afterEach(() => {
    expect(missingFonts, "font requests with no frozen copy").toEqual([]);
  });

  test("game vibe", async ({ page }) => {
    await expect(page.locator("[data-feed-state]")).toHaveScreenshot("telemetry-game.png", {
      timeout: 15_000,
    });
  });

  test("default vibe", async ({ page }) => {
    await page.getByRole("radio", { name: "Default" }).click();
    await page.evaluate(() => document.fonts.ready);

    await expect(page.locator("[data-feed-state]")).toHaveScreenshot("telemetry-default.png", {
      timeout: 15_000,
    });
  });
});

/* ── EmptyState at 375px (ADR-109) ─────────────── */

test.describe("empty state 375", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  for (const scheme of ["light", "dark"] as const) {
    for (const variant of [
      "emptystate-first-use",
      "emptystate-default",
      "emptystate-cleared",
      "emptystate-error",
      "emptystate-no-permission",
    ] as const) {
      test(`${scheme} / ${variant}-375`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce", colorScheme: scheme });
        await page.goto("visual-test", { waitUntil: "domcontentloaded" });
        await page.evaluate(() => document.fonts.ready);
        const section = page.getByTestId(variant);
        await expect(section).toBeVisible();
        await expect(section).toHaveScreenshot(`${scheme}-${variant}-375.png`, {
          timeout: 15_000,
        });
      });
    }
  }
});
