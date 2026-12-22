import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Input group docs at 375×812, light mode. Confirmed on the live site: the
 * Select's 200px floor plus the Apply button's content width squeezed the
 * middle field to a stub and painted the button past the column. The joined
 * row has to stay inside that column with a usable field, and a desktop
 * width keeps the 200px select beside a content-sized field.
 */

const THEME_KEY = "mbe-theme-preference";
const CONSENT = JSON.stringify({
  consented: true,
  preferences: { essential: true, analytics: true, functional: true, marketing: true },
});

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function openInputGroup(page: Page, width: number) {
  await page.addInitScript(
    ({ themeKey, consent }) => {
      localStorage.setItem(themeKey, "light");
      localStorage.setItem("rialto-cookie-consent", consent);
    },
    { themeKey: THEME_KEY, consent: CONSENT }
  );
  await page.setViewportSize({ width, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.goto("components/input-group");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.evaluate(() => document.fonts.ready);
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

function section(page: Page, title: string): Locator {
  return page.getByRole("heading", { name: title, exact: true }).locator("..");
}

/** The section's content column: the block under the heading. */
async function contentRight(sectionLocator: Locator): Promise<number> {
  return sectionLocator.evaluate((el) => {
    const content = el.lastElementChild ?? el;
    return content.getBoundingClientRect().right;
  });
}

function sameRow(a: Box, b: Box) {
  const overlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  expect(overlap).toBeGreaterThan(Math.min(a.height, b.height) * 0.5);
}

test.describe("input group at 375px", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("select, field, and apply stay inside the column with a usable field", async ({ page }) => {
    await openInputGroup(page, 375);
    const demo = section(page, "Select + Input + Button");
    const group = demo.getByRole("group");
    await group.scrollIntoViewIfNeeded();

    const select = group.getByRole("combobox", { name: "Channel" });
    const field = group.getByRole("textbox", { name: "Threshold value" });
    const apply = group.getByRole("button", { name: "Apply" });
    const selectBox = await boxOf(select);
    const fieldBox = await boxOf(field);
    const applyBox = await boxOf(apply);
    const groupBox = await boxOf(group);
    const right = await contentRight(demo);

    expect(groupBox.x + groupBox.width).toBeLessThanOrEqual(right + 1);
    expect(selectBox.x + selectBox.width).toBeLessThanOrEqual(right + 1);
    expect(fieldBox.x + fieldBox.width).toBeLessThanOrEqual(right + 1);
    expect(applyBox.x + applyBox.width).toBeLessThanOrEqual(right + 1);
    expect(fieldBox.width).toBeGreaterThanOrEqual(96);
    expect(selectBox.width).toBeGreaterThanOrEqual(64);
    expect(applyBox.width).toBeGreaterThanOrEqual(48);
    sameRow(selectBox, fieldBox);
    sameRow(fieldBox, applyBox);

    const paired = section(page, "Select + Input");
    const pairedField = paired.getByRole("textbox", { name: "Threshold" });
    const pairedBox = await boxOf(pairedField);
    const pairedRight = await contentRight(paired);
    expect(pairedBox.x + pairedBox.width).toBeLessThanOrEqual(pairedRight + 1);
    expect(pairedBox.width).toBeGreaterThanOrEqual(100);
  });

  test("every joined row stays inside its section", async ({ page }) => {
    await openInputGroup(page, 375);
    const headings = page.getByRole("heading", { level: 2 });
    const count = await headings.count();
    expect(count).toBeGreaterThan(0);

    for (let i = 0; i < count; i++) {
      const heading = headings.nth(i);
      const block = heading.locator("..");
      const groups = block.getByRole("group");
      const groupCount = await groups.count();
      if (groupCount === 0) continue;
      const right = await contentRight(block);
      for (let g = 0; g < groupCount; g++) {
        const group = groups.nth(g);
        await group.scrollIntoViewIfNeeded();
        const groupBox = await boxOf(group);
        expect(groupBox.x + groupBox.width).toBeLessThanOrEqual(right + 1);
        const controls = group.locator("input, button");
        const controlCount = await controls.count();
        for (let c = 0; c < controlCount; c++) {
          const control = await boxOf(controls.nth(c));
          expect(control.x).toBeGreaterThanOrEqual(groupBox.x - 1);
          expect(control.x + control.width).toBeLessThanOrEqual(right + 1);
        }
      }
    }
  });
});

test.describe("input group at desktop width", () => {
  test.use({ viewport: { width: 1280, height: 812 } });

  test("keeps a 200px select and a content-sized field on one row", async ({ page }) => {
    await openInputGroup(page, 1280);
    const demo = section(page, "Select + Input + Button");
    const group = demo.getByRole("group");
    await group.scrollIntoViewIfNeeded();

    const selectBox = await boxOf(group.getByRole("combobox", { name: "Channel" }));
    const fieldBox = await boxOf(group.getByRole("textbox", { name: "Threshold value" }));
    const applyBox = await boxOf(group.getByRole("button", { name: "Apply" }));
    const groupBox = await boxOf(group);
    const right = await contentRight(demo);

    expect(selectBox.width).toBeGreaterThanOrEqual(190);
    expect(selectBox.width).toBeLessThanOrEqual(210);
    expect(fieldBox.width).toBeGreaterThanOrEqual(100);
    expect(fieldBox.width).toBeLessThanOrEqual(320);
    expect(groupBox.width).toBeLessThanOrEqual(560);
    expect(groupBox.x + groupBox.width).toBeLessThanOrEqual(right + 1);
    expect(applyBox.x + applyBox.width).toBeLessThanOrEqual(right + 1);
    sameRow(selectBox, fieldBox);
    sameRow(fieldBox, applyBox);
  });

  test("joined controls share height, strip interior radii, and drop resting shadows", async ({
    page,
  }) => {
    await openInputGroup(page, 1280);
    const titles = [
      "Input + Button",
      "Select + Input",
      "Input + Input (Range)",
      "Select + Input + Button",
    ];

    for (const title of titles) {
      const demo = section(page, title);
      const group = demo.getByRole("group");
      await group.scrollIntoViewIfNeeded();

      const controls = group.locator("[data-rialto-group-control]");
      const count = await controls.count();
      expect(count, `${title} control count`).toBeGreaterThanOrEqual(2);

      const metrics = await controls.evaluateAll((els) =>
        els.map((el) => {
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return {
            kind: el.getAttribute("data-rialto-group-control"),
            height: rect.height,
            tl: style.borderTopLeftRadius,
            tr: style.borderTopRightRadius,
            br: style.borderBottomRightRadius,
            bl: style.borderBottomLeftRadius,
            boxShadow: style.boxShadow,
          };
        })
      );

      const baseHeight = metrics[0]!.height;
      for (let i = 0; i < metrics.length; i++) {
        const m = metrics[i]!;
        expect(Math.abs(m.height - baseHeight), `${title} control ${i} height`).toBeLessThanOrEqual(
          1
        );

        if (i === 0) {
          expect(m.tl, `${title} first top-left`).toBe("6px");
          expect(m.bl, `${title} first bottom-left`).toBe("6px");
          expect(m.tr, `${title} first interior top-right`).toBe("0px");
          expect(m.br, `${title} first interior bottom-right`).toBe("0px");
        } else if (i === metrics.length - 1) {
          expect(m.tl, `${title} last interior top-left`).toBe("0px");
          expect(m.bl, `${title} last interior bottom-left`).toBe("0px");
          expect(m.tr, `${title} last top-right`).toBe("6px");
          expect(m.br, `${title} last bottom-right`).toBe("6px");
        } else {
          expect(m.tl, `${title} mid top-left`).toBe("0px");
          expect(m.bl, `${title} mid bottom-left`).toBe("0px");
          expect(m.tr, `${title} mid top-right`).toBe("0px");
          expect(m.br, `${title} mid bottom-right`).toBe("0px");
        }

        if (m.kind === "select" || m.kind?.startsWith("button")) {
          expect(m.boxShadow, `${title} ${m.kind} resting shadow`).toBe("none");
        }
      }
    }
  });
});
