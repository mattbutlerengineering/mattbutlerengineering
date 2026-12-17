import { test, expect, type Page } from "@playwright/test";

/** Subpixel rounding. A real overflow is tens of pixels. */
const EDGE_SLACK_PX = 1;

/**
 * 320 is the reported clip ("OpenTelemetry" ~311px in a ~254px heading box).
 * 360 is the other width under the type step-down. 375 and 1280 are visual
 * baselines and keep size 2; 390 and 768 already fit the word at size 2.
 */
const VIEWPORTS = [
  { label: "narrow", width: 320, height: 568, mobile: true, requireFit: true },
  { label: "small-android", width: 360, height: 800, mobile: true, requireFit: true },
  { label: "mobile", width: 375, height: 812, mobile: true, requireFit: false },
  { label: "phone", width: 390, height: 844, mobile: true, requireFit: true },
  { label: "tablet", width: 768, height: 1024, mobile: false, requireFit: true },
  { label: "desktop", width: 1280, height: 720, mobile: false, requireFit: false },
] as const;

interface HeadingMeasure {
  text: string;
  fontSize: string;
  fontFamily: string;
  textWidth: number;
  clientWidth: number;
  right: number;
}

interface PageMeasure {
  clientWidth: number;
  scrollWidth: number;
  headings: HeadingMeasure[];
}

async function openObservability(page: Page, width: number, height: number) {
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width, height });
  await page.goto("/observability");
  await expect(page.getByRole("heading", { level: 2, name: "OpenTelemetry" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => document.fonts.load('400 48px "Bricolage Grotesque"'));
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
}

async function measure(page: Page): Promise<PageMeasure> {
  return page.evaluate(() => {
    const headings = [...document.querySelectorAll("main h1, main h2")].flatMap((el) => {
      if (!(el instanceof HTMLElement)) return [];
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      const style = getComputedStyle(el);
      return [
        {
          text: el.textContent?.trim() ?? "",
          fontSize: style.fontSize,
          fontFamily: style.fontFamily,
          textWidth: text.width,
          clientWidth: el.clientWidth,
          right: text.right,
        },
      ];
    });
    return {
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      headings,
    };
  });
}

for (const viewport of VIEWPORTS) {
  test.describe(`observability headings @ ${viewport.label} (${viewport.width}px)`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.mobile,
      hasTouch: viewport.mobile,
    });

    test("headings stay inside the viewport", async ({ page }) => {
      await openObservability(page, viewport.width, viewport.height);
      const layout = await measure(page);
      const openTelemetry = layout.headings.find((heading) => heading.text === "OpenTelemetry");

      expect(openTelemetry, "OpenTelemetry heading is missing").toBeDefined();
      expect(
        openTelemetry?.fontFamily,
        "measure the display face; a fallback sans hides the overflow"
      ).toMatch(/Bricolage Grotesque/);

      expect(
        layout.scrollWidth,
        `page is ${layout.scrollWidth}px wide in a ${layout.clientWidth}px viewport`
      ).toBeLessThanOrEqual(layout.clientWidth + EDGE_SLACK_PX);

      // 375 and 1280 are visual baselines. Size 2 stays so those shots do not
      // move. At 1280 the three-column card is still narrower than the word;
      // that overlap is pre-existing and out of this narrow-width fix.
      if (viewport.width >= 375) {
        expect(parseFloat(openTelemetry?.fontSize ?? "0")).toBeGreaterThan(40);
      }

      if (!viewport.requireFit) return;

      for (const heading of layout.headings) {
        expect(
          heading.textWidth,
          `"${heading.text}" glyphs are ${Math.round(heading.textWidth)}px in a ${Math.round(heading.clientWidth)}px box`
        ).toBeLessThanOrEqual(heading.clientWidth + EDGE_SLACK_PX);
        expect(
          heading.right,
          `"${heading.text}" ends at ${Math.round(heading.right)}px in a ${layout.clientWidth}px viewport`
        ).toBeLessThanOrEqual(layout.clientWidth + EDGE_SLACK_PX);
      }
    });
  });
}
