import { expect, test, type Page } from "@playwright/test";

const TOKEN = { sm: 32, md: 40, lg: 48 } as const;

/** Controls that share the size token. Growable fields assert min height. */
const FIXED = [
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

const MIN_ONLY = ["autocomplete", "combobox", "tags", "segmented"] as const;

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((value) => {
    document.documentElement.setAttribute("data-theme", value);
  }, theme);
}

async function boxHeight(page: Page, size: string, name: string): Promise<number> {
  const cell = page.locator(`[data-size="${size}"] [data-control="${name}"]`);
  const target =
    name === "select"
      ? cell.locator('[role="combobox"]')
      : name === "button" || name.startsWith("icon")
        ? cell.locator("button")
        : name === "segmented"
          ? cell.locator('[role="radiogroup"]')
          : name === "combobox" || name === "tags"
            ? cell.locator("input").locator("xpath=ancestor::*[contains(@class,'')][1]")
            : name === "number"
              ? cell.locator("input")
              : name === "pin"
                ? cell.locator("input").first()
                : name === "textarea"
                  ? cell.locator("textarea")
                  : cell.locator("input, [role='combobox']").first();
  const box = await target.boundingBox();
  expect(box, `${size} ${name} has a box`).not.toBeNull();
  return Math.round((box?.height ?? 0) * 100) / 100;
}

for (const theme of ["light", "dark"] as const) {
  test(`same-size controls share a height in ${theme}`, async ({ page }) => {
    await page.goto("/");
    await setTheme(page, theme);

    for (const size of ["sm", "md", "lg"] as const) {
      const expected = TOKEN[size];
      const heights: Record<string, number> = {};
      for (const name of FIXED) {
        heights[name] = await boxHeight(page, size, name);
        expect(heights[name], `${theme} ${size} ${name}`).toBe(expected);
      }
      const unique = new Set(Object.values(heights));
      expect([...unique], `${theme} ${size} fixed controls`).toEqual([expected]);

      for (const name of MIN_ONLY) {
        if (name === "segmented" && size === "lg") continue;
        if ((name === "autocomplete" || name === "combobox" || name === "tags") && size !== "md") {
          continue;
        }
        const height = await boxHeight(page, size, name);
        expect(height, `${theme} ${size} ${name} min`).toBeGreaterThanOrEqual(expected);
      }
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
