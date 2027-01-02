import { test, expect } from "./fixtures.js";
import { mockDemoVenue } from "./helpers/demo-venue.js";

/**
 * The Availability overview (#15737): the numbered rules stay in order, and rows 1–3 show
 * scannable tables. Checked at desktop and 375px so the tables do not overflow the page.
 */

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 375, height: 812 };

async function openHub(page: Parameters<typeof mockDemoVenue>[0]) {
  await mockDemoVenue(page);
  await page.goto("availability");
  await expect(page.getByRole("heading", { name: "Your rules" })).toBeVisible();
}

test.describe("Availability hub rule details", () => {
  test("keeps the numbered rules and shows weekly hours as a Day and Hours table", async ({
    mockedPage: page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await openHub(page);
    await expect(page.getByText("Later rules win on the dates they cover.")).toBeVisible();
    const rules = page.getByRole("list", { name: "Your rules" });
    await expect(rules.getByRole("heading", { level: 3 })).toHaveText([
      "Regular hours",
      "Seasonal hours",
      "Date exceptions and holidays",
      "Blocks",
      "Booking rules",
    ]);
    const regular = page.getByTestId("hub-row-1");
    await expect(regular.getByRole("link", { name: "Edit Regular hours" })).toBeVisible();
    const table = regular.getByRole("table", { name: "Regular hours by day" });
    await expect(table.getByRole("columnheader", { name: "Day" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Hours" })).toBeVisible();
    await expect(table.getByText("Lunch")).toBeVisible();
    await expect(table.getByText("Dinner")).toBeVisible();
    const exceptions = page.getByTestId("hub-row-3");
    await expect(exceptions.getByRole("columnheader", { name: "Date" })).toBeVisible();
    await expect(exceptions.getByRole("columnheader", { name: "What happens" })).toBeVisible();
  });

  test("fits the rule tables at 375px with no page overflow", async ({ mockedPage: page }) => {
    await page.setViewportSize(PHONE);
    await openHub(page);
    await expect(page.getByTestId("hub-row-1").getByRole("table")).toBeVisible();
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
  });
});
