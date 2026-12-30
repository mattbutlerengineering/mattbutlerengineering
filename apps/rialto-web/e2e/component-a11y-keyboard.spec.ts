import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("Tabs: Tab from the selected tab enters a panel with no focusable content", async ({
  page,
}) => {
  await page.goto("components/tabs");
  await page.waitForLoadState("networkidle");

  const firstList = page.getByRole("tablist").first();
  await firstList.getByRole("tab", { name: "Performance" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(firstList.getByRole("tab", { name: "Chassis" })).toBeFocused();

  await page.keyboard.press("Tab");
  const chassisPanel = page.getByRole("tabpanel").first();
  await expect(chassisPanel).toBeFocused();
  await expect(chassisPanel).toContainText("Carbon fiber monocoque");
});

test("DropdownMenu: clicking a disabled item keeps focus in the open menu", async ({ page }) => {
  await page.goto("components/dropdown-menu");
  await page.waitForLoadState("networkidle");

  const actions = page.getByRole("button", { name: "Actions", exact: true });
  await actions.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Copy" })).toBeFocused();

  await page.getByRole("menuitem", { name: "Archive" }).click({ force: true });
  await expect(menu).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Copy" })).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Paste" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(actions).toBeFocused();
});

test("DropdownMenu demo: overflow trigger has a descriptive accessible name", async ({ page }) => {
  await page.goto("components/dropdown-menu");
  await page.waitForLoadState("networkidle");

  const trigger = page.getByRole("button", { name: "Actions for FP1 — Fiorano" });
  await expect(trigger).toBeVisible();
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu", { name: "Actions for FP1 — Fiorano" })).toBeVisible();
});

test("Tree: items expose level and position in set", async ({ page }) => {
  await page.goto("components/tree");
  await page.waitForLoadState("networkidle");

  const src = page.getByRole("treeitem", { name: "src" }).first();
  await expect(src).toHaveAttribute("aria-expanded", "true");
  await expect(src).toHaveAttribute("aria-level", "1");
  await expect(src).toHaveAttribute("aria-posinset", "1");
  await expect(src).toHaveAttribute("aria-setsize", "4");

  const components = page.getByRole("treeitem", { name: "components" }).first();
  await expect(components).toHaveAttribute("aria-level", "2");
  await expect(components).toHaveAttribute("aria-posinset", "1");
  await expect(components).toHaveAttribute("aria-setsize", "4");
  await expect(components).toHaveAttribute("aria-expanded", "false");

  await src.focus();
  await page.keyboard.press("ArrowDown");
  await expect(components).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(components).toHaveAttribute("aria-expanded", "true");
  const button = page.getByRole("treeitem", { name: "Button.tsx" }).first();
  await expect(button).toHaveAttribute("aria-level", "3");
  await expect(button).toHaveAttribute("aria-setsize", "3");
  await page.keyboard.press("ArrowRight");
  await expect(button).toBeFocused();
  await page.keyboard.press("Home");
  await expect(src).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("treeitem", { name: "tsconfig.json" }).first()).toBeFocused();

  const { violations } = await new AxeBuilder({ page })
    .include('[role="tree"]')
    .disableRules(["color-contrast"])
    .analyze();
  expect(violations).toEqual([]);
});
