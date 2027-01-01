import { readingTextProblems } from "@mbe/ui-quality-capture/reading-text";
import { buildPublicMenuFixture, buildPublicVenueConfigFixture } from "./api-mocks.js";
import { expect, test } from "./fixtures.js";

// Guests read these pages on a phone: paragraphs are at least 16px and about 65 characters
// wide (ADR-106), and links in a sentence are underlined (ADR-104). The venue writes the long
// text on them, so the mocks bring some.
const LONG =
  "A neighbourhood room with a wood oven and a short menu that changes with the market, " +
  "where the kitchen is open to the dining room and the last table is never hurried out.";

for (const width of [1280, 390]) {
  for (const route of ["book/e2e-test-bistro", "menu/e2e-test-bistro/dinner"]) {
    test(`guest reading text at ${width}px: ${route}`, async ({ mockedPage: page }) => {
      await page.route("**/public/v1/venues/*", (r) =>
        r.fulfill({
          json: {
            data: { ...buildPublicVenueConfigFixture(), profile: { description: LONG } },
          },
        })
      );
      const menu = buildPublicMenuFixture();
      const sections = menu.sections.map((section) => ({
        ...section,
        items: section.items.map((item) => ({ ...item, description: LONG })),
      }));
      await page.route(/\/public\/v1\/venues\/[^/?]+\/menus\/dinner(\?.*)?$/, (r) =>
        r.fulfill({ json: { data: { ...menu, description: LONG, sections } } })
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/hospitality/${route}`);
      await expect.poll(async () => (await readingTextProblems(page)).measured).toBeGreaterThan(0);
      const { small, wide, links } = await readingTextProblems(page);
      expect({ small, wide, links }).toEqual({ small: [], wide: [], links: [] });
    });
  }
}
