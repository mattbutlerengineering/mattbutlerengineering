import { expect, test } from "@playwright/test";
import { readingTextProblems } from "@mbe/ui-quality-capture/reading-text";

// ADR-104 (underlined links), ADR-105 (the page title is the largest heading) and ADR-106
// (16px and about 65 characters a line), measured on the pages as they are drawn.
const ROUTES = [
  "",
  "privacy",
  "components/button",
  "components/copy-button",
  "components/icon-button",
  "components/autocomplete",
  "components/agent-design-guide",
] as const;

for (const width of [1280, 390]) {
  for (const route of ROUTES) {
    test(`reading text at ${width}px: ${route || "overview"}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(route);
      await expect(page.locator("h1").first()).toBeVisible();
      await expect.poll(async () => (await readingTextProblems(page)).measured).toBeGreaterThan(0);
      expect(await readingTextProblems(page)).toEqual({
        measured: expect.any(Number),
        small: [],
        wide: [],
        links: [],
        headings: [],
      });
    });
  }
}
