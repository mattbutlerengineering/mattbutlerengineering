import { expect, test, type Locator, type Page } from "@playwright/test";

const SIZES = ["sm", "md", "lg"] as const;
type Size = (typeof SIZES)[number];

const TOKEN: Record<Size, number> = { sm: 32, md: 40, lg: 48 };
const TOUCH_MIN = 44;
/** Two md heights (ADR-108 decision 2). */
const TEXTAREA = TOKEN.md * 2;
/** PinInput cells are squares one step above the control of the same size. */
const PIN_EDGE: Record<Size, number> = { sm: 40, md: 48, lg: 56 };

/** Single-line controls that follow the section's size. */
const SIZED = [
  "input",
  "search",
  "date",
  "select",
  "datepicker",
  "timepicker",
  "number",
  "button",
  "icon-button",
  "icon-search",
] as const;

/** Single-line controls with no size prop: md in every section. */
const MD_ONLY = ["native-select", "autocomplete", "combobox"] as const;

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((value) => {
    document.documentElement.setAttribute("data-theme", value);
  }, theme);
}

function control(cell: Locator, name: string): Locator {
  switch (name) {
    case "select":
      return cell.locator('[role="combobox"]');
    case "native-select":
      return cell.locator("select");
    case "button":
    case "icon-button":
    case "icon-search":
      return cell.locator("button");
    case "segmented":
      return cell.locator('[role="radiogroup"]');
    case "combobox":
    case "tags":
      // The bordered box that wraps the chips and the text input.
      return cell.locator("input").locator("xpath=..");
    case "textarea":
      return cell.locator("textarea");
    default:
      return cell.locator("input").first();
  }
}

async function heightOf(target: Locator, label: string): Promise<number> {
  const box = await target.boundingBox();
  expect(box, `${label} has a box`).not.toBeNull();
  return Math.round((box?.height ?? 0) * 100) / 100;
}

const cellOf = (page: Page, size: Size, name: string) =>
  page.locator(`[data-size="${size}"] [data-control="${name}"]`);

/** Measures every control in a section and compares the whole set at once. */
async function expectSection(page: Page, size: Size, floor: number) {
  const expected: Record<string, number> = {
    ...Object.fromEntries(SIZED.map((name) => [name, Math.max(TOKEN[size], floor)])),
    ...Object.fromEntries(MD_ONLY.map((name) => [name, Math.max(TOKEN.md, floor)])),
    textarea: TEXTAREA,
    pin: Math.max(PIN_EDGE[size], floor),
  };
  // On touch a tag's dismiss button is itself 44px, so the box around the chip
  // is taller than the floor. With a mouse it is the md height like the rest.
  const tags = await heightOf(control(cellOf(page, size, "tags"), "tags"), `${size} tags`);
  if (floor > 0) expect(tags, `${size} tags floor`).toBeGreaterThanOrEqual(floor);
  else expect(tags, `${size} tags`).toBe(TOKEN.md);
  const actual: Record<string, number> = {};
  for (const name of Object.keys(expected)) {
    actual[name] = await heightOf(control(cellOf(page, size, name), name), `${size} ${name}`);
  }
  expect(actual, `${size} control heights`).toEqual(expected);
}

for (const theme of ["light", "dark"] as const) {
  test(`same-size controls share a height in ${theme}`, async ({ page }) => {
    await page.goto("/");
    await setTheme(page, theme);

    for (const size of SIZES) {
      await expectSection(page, size, 0);
      if (size === "lg") continue; // SegmentedControl has no lg size.
      const track = control(cellOf(page, size, "segmented"), "segmented");
      expect(await heightOf(track, `${size} segmented`), `${theme} ${size} segmented`).toBe(
        TOKEN[size]
      );
    }

    const activity = page.locator('[data-row="activity"]');
    const actor = await activity.locator('[role="combobox"]').boundingBox();
    const dates = activity.locator('input[type="date"]');
    const from = await dates.nth(0).boundingBox();
    const to = await dates.nth(1).boundingBox();
    const search = await activity.locator('input[type="search"]').boundingBox();
    expect(actor?.height).toBe(TOKEN.md);
    expect(from?.height).toBe(TOKEN.md);
    expect(to?.height).toBe(TOKEN.md);
    expect(search?.height).toBe(TOKEN.md);

    const labels = activity.locator("label");
    const tops = await labels.evaluateAll((nodes) =>
      nodes.map((node) => Math.round(node.getBoundingClientRect().top))
    );
    expect(new Set(tops).size, `${theme} activity labels share a top`).toBe(1);
  });
}

test.describe("touch at 375px", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("every control meets the 44px floor", async ({ page }) => {
    await page.goto("/");
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

    for (const size of SIZES) {
      await expectSection(page, size, TOUCH_MIN);
      if (size === "lg") continue;
      // The segment is the target; the track adds its own padding around it.
      const segments = cellOf(page, size, "segmented").locator('[role="radio"]');
      for (const segment of await segments.all()) {
        expect(await heightOf(segment, `${size} segment`), `${size} segment`).toBe(TOUCH_MIN);
      }
    }
  });
});
