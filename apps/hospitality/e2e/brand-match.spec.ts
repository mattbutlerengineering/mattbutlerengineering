import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { mockBrandMatch } from "./api-mocks.js";

// Brand Match (#11827): the owner reads brand colours off their website, saves
// one, and the public booking page renders with it. Extract is mocked, so no
// network is needed.
const VENUE_SLUG = "e2e-test-bistro";
const GREEN = "#1a6b4f";
const GREEN_RGB = "rgb(26, 107, 79)";
const MAROON = "#8b2f2f";
const MAROON_HOVER = "#6f2626";
const MAROON_RGB = "rgb(139, 47, 47)";

async function expectWidgetAccent(page: Page, rgb: string): Promise<void> {
  await page.goto(`book/${VENUE_SLUG}`);
  const cta = page.getByRole("button", { name: "Find Available Times" });
  await expect(cta).toBeVisible();
  await expect(cta).toHaveCSS("border-top-color", rgb);
}

test.describe("Brand Match", () => {
  test("extract, pick a swatch, save, then the public page wears the brand", async ({
    mockedPage,
  }) => {
    const mock = await mockBrandMatch(mockedPage, { colors: [GREEN, MAROON] });
    await mockedPage.goto("settings?section=booking");

    await mockedPage.getByRole("textbox", { name: "Your website" }).fill("https://bistro.example");
    await mockedPage.getByRole("button", { name: "Find brand colours" }).click();

    const candidates = mockedPage.getByRole("group", { name: "Colours from your website" });
    await candidates.getByRole("button", { name: `Use ${GREEN}` }).click();
    await expect(candidates.getByRole("button", { name: `Use ${GREEN}` })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(mockedPage.getByRole("textbox", { name: "Accent colour" })).toHaveValue(GREEN);

    await mockedPage.getByRole("button", { name: "Save theme" }).click();
    await expect
      .poll(() => mock.savedTheme())
      .toMatchObject({ accent: GREEN, source: "extracted" });

    await expectWidgetAccent(mockedPage, GREEN_RGB);
  });

  test("a 422 from extract falls back to the manual picker, which still saves", async ({
    mockedPage,
  }) => {
    const mock = await mockBrandMatch(mockedPage, { colors: null });
    await mockedPage.goto("settings?section=booking");

    await mockedPage.getByRole("textbox", { name: "Your website" }).fill("https://nope.example");
    await mockedPage.getByRole("button", { name: "Find brand colours" }).click();
    await expect(mockedPage.getByRole("alert")).toBeVisible();
    await expect(mockedPage.getByRole("group", { name: "Colours from your website" })).toHaveCount(
      0
    );

    await mockedPage.getByRole("textbox", { name: "Accent colour" }).fill(MAROON);
    await mockedPage.getByRole("textbox", { name: "Accent hover colour" }).fill(MAROON_HOVER);
    await mockedPage.getByRole("button", { name: "Save theme" }).click();
    await expect
      .poll(() => mock.savedTheme())
      .toMatchObject({ accent: MAROON, accentHover: MAROON_HOVER, source: "manual" });

    await expectWidgetAccent(mockedPage, MAROON_RGB);
  });
});
