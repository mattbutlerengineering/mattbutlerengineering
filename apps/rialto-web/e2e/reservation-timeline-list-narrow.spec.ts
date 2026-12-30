import { expect, test, type Page } from "@playwright/test";

/**
 * Reservation Timeline List view at 375px. Confirmed on the live site in
 * light and dark: guest names ellipsize ("Clara Suz…") because the nowrap
 * status/price column squeezes the name, room · nights · source wraps onto
 * three lines, and the day heading sits beside the daily summary so both
 * wrap. Narrow Grid already shows full names. Desktop List is fine.
 */

const THEME_KEY = "mbe-theme-preference";
const CONSENT = JSON.stringify({
  consented: true,
  preferences: { essential: true, analytics: true, functional: true, marketing: true },
});

async function openTimeline(page: Page, width: number, scheme: "light" | "dark") {
  await page.addInitScript(
    ({ themeKey, consent, theme }) => {
      localStorage.setItem(themeKey, theme);
      localStorage.setItem("rialto-cookie-consent", consent);
    },
    { themeKey: THEME_KEY, consent: CONSENT, theme: scheme }
  );
  await page.setViewportSize({ width, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: scheme });
  await page.goto("examples/reservation-timeline");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
  await page.evaluate(() => document.fonts.ready);
}

async function switchToList(page: Page) {
  await page.getByRole("radio", { name: "List" }).click();
  await expect(page.getByRole("radio", { name: "List" })).toHaveAttribute("aria-checked", "true");
}

async function assertNarrowListReadable(page: Page) {
  const clara = page.getByRole("button", { name: /Clara Suzuki/ }).first();
  await clara.scrollIntoViewIfNeeded();
  await expect(clara).toBeVisible();

  const layout = await clara.evaluate((row) => {
    const name = row.querySelector("span");
    const status = [...row.querySelectorAll("span")].at(-1);
    const meta = name?.nextElementSibling;
    if (!name || !status || !meta) {
      return null;
    }
    const nameBox = name.getBoundingClientRect();
    const statusBox = status.getBoundingClientRect();
    const metaBox = meta.getBoundingClientRect();
    return {
      nameText: name.textContent ?? "",
      nameTruncated: name.scrollWidth > name.clientWidth + 1,
      nameWidth: nameBox.width,
      statusBelowName: statusBox.top >= nameBox.bottom - 1,
      metaLines: Math.round(metaBox.height / parseFloat(getComputedStyle(meta).lineHeight || "16")),
    };
  });

  expect(layout).not.toBeNull();
  expect(layout!.nameText).toBe("Clara Suzuki");
  expect(layout!.nameTruncated).toBe(false);
  expect(layout!.nameWidth).toBeGreaterThan(120);
  expect(layout!.statusBelowName).toBe(true);
  expect(layout!.metaLines).toBeLessThanOrEqual(2);

  const header = page
    .getByRole("region", { name: /Thursday/ })
    .locator("header")
    .first();
  const headerLayout = await header.evaluate((el) => {
    const heading = el.children[0];
    const summary = el.children[1];
    if (!heading || !summary) return null;
    const headingBox = heading.getBoundingClientRect();
    const summaryBox = summary.getBoundingClientRect();
    return {
      headingText: heading.textContent ?? "",
      summaryText: summary.textContent ?? "",
      summaryBelowHeading: summaryBox.top >= headingBox.bottom - 1,
      headingLines: Math.round(
        headingBox.height / parseFloat(getComputedStyle(heading).lineHeight || "16")
      ),
    };
  });
  expect(headerLayout).not.toBeNull();
  expect(headerLayout!.headingText).toMatch(/Thursday/);
  expect(headerLayout!.summaryText).toMatch(/Arrivals:/);
  expect(headerLayout!.summaryBelowHeading).toBe(true);
  expect(headerLayout!.headingLines).toBeLessThanOrEqual(2);
}

test.describe("reservation timeline list at 375px", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("shows full guest names and stacks the day header in light mode", async ({ page }) => {
    await openTimeline(page, 375, "light");
    await switchToList(page);
    await assertNarrowListReadable(page);
  });

  test("shows full guest names and stacks the day header in dark mode", async ({ page }) => {
    await openTimeline(page, 375, "dark");
    await switchToList(page);
    await assertNarrowListReadable(page);
  });

  test("keeps Grid names readable at 375px", async ({ page }) => {
    await openTimeline(page, 375, "light");
    const ingrid = page.getByRole("button", { name: /Ingrid García/ }).first();
    await ingrid.scrollIntoViewIfNeeded();
    const truncated = await ingrid.evaluate((row) => {
      const name = row.querySelector("span");
      return name ? name.scrollWidth > name.clientWidth + 1 : true;
    });
    expect(truncated).toBe(false);
    await expect(ingrid).toContainText("Ingrid García");
  });
});

test("reservation timeline list keeps a side-by-side row on desktop", async ({ page }) => {
  await openTimeline(page, 1280, "light");
  await switchToList(page);
  const clara = page.getByRole("button", { name: /Clara Suzuki/ }).first();
  await clara.scrollIntoViewIfNeeded();
  const layout = await clara.evaluate((row) => {
    const name = row.querySelector("span");
    const status = [...row.querySelectorAll("span")].at(-1);
    if (!name || !status) return null;
    const nameBox = name.getBoundingClientRect();
    const statusBox = status.getBoundingClientRect();
    const overlap =
      Math.min(nameBox.bottom, statusBox.bottom) - Math.max(nameBox.top, statusBox.top);
    return {
      nameText: name.textContent ?? "",
      nameTruncated: name.scrollWidth > name.clientWidth + 1,
      sameRow: overlap > Math.min(nameBox.height, statusBox.height) * 0.5,
      statusAfterName: statusBox.left >= nameBox.right - 1,
    };
  });
  expect(layout).not.toBeNull();
  expect(layout!.nameText).toBe("Clara Suzuki");
  expect(layout!.nameTruncated).toBe(false);
  expect(layout!.sameRow).toBe(true);
  expect(layout!.statusAfterName).toBe(true);
});
