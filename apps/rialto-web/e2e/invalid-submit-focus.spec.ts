/**
 * A failed submit moves focus to the first invalid field and scrolls it
 * into view. Checkout used to leave focus on Pay, so at 390px the Name on
 * card error sat above the fold. Register Team had the same gap on Next.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

const THEME_KEY = "mbe-theme-preference";
const CONSENT = JSON.stringify({
  consented: true,
  preferences: { essential: true, analytics: true, functional: true, marketing: true },
});

async function openPage(page: Page, path: string, width: number, height: number) {
  await page.addInitScript(
    ({ themeKey, consent }) => {
      localStorage.setItem(themeKey, "light");
      localStorage.setItem("rialto-cookie-consent", consent);
    },
    { themeKey: THEME_KEY, consent: CONSENT }
  );
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.evaluate(() => document.fonts.ready);
}

async function expectInViewport(locator: Locator) {
  const box = await locator.boundingBox();
  const viewport = locator.page().viewportSize();
  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(box!.width).toBeGreaterThan(0);
  expect(box!.y).toBeGreaterThanOrEqual(-1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1);
}

test.describe("checkout invalid submit focus", () => {
  test("moves focus to Name on card when Pay is clicked empty", async ({ page }) => {
    await openPage(page, "examples/checkout", 1280, 900);
    const pay = page.getByRole("button", { name: /^Pay / });
    await pay.click();

    const name = page.getByLabel("Name on card");
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Card number")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Expiry (MM/YY)")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Security code")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Name on card is required")).toBeVisible();
    await expect(page.getByText("Enter a 16-digit card number")).toBeVisible();
    await expect(page.getByText("Enter expiry as MM/YY")).toBeVisible();
    await expect(page.getByText("Enter a 3 or 4-digit security code")).toBeVisible();
    await expect(pay).not.toBeFocused();
    await expect(page.getByRole("heading", { name: /You.re all set/ })).toHaveCount(0);
  });

  test("scrolls Name on card into view at 390px", async ({ page }) => {
    // Short enough that pinning Pay to the bottom of the scrollport leaves
    // Name on card above the fold. Width matches the reported phone repro.
    await openPage(page, "examples/checkout", 390, 360);
    const pay = page.getByRole("button", { name: /^Pay / });
    // Pin Pay to the bottom of the scrollport, which is where a click lands
    // on a phone. Name on card is then above the viewport.
    await pay.evaluate((el) => el.scrollIntoView({ block: "end", inline: "nearest" }));
    const name = page.getByLabel("Name on card");
    const before = await name.boundingBox();
    expect(before).not.toBeNull();
    expect(before!.y + before!.height).toBeLessThanOrEqual(0);

    await pay.click();

    await expect(name).toBeFocused();
    await expectInViewport(name);
    await expect(page.getByText("Name on card is required")).toBeVisible();
  });

  test("moves focus to the card number when the name is already valid", async ({ page }) => {
    await openPage(page, "examples/checkout", 1280, 900);
    await page.getByLabel("Name on card").fill("Ada Lovelace");
    await page.getByRole("button", { name: /^Pay / }).click();

    const cardNumber = page.getByLabel("Card number");
    await expect(cardNumber).toBeFocused();
    await expect(cardNumber).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Name on card")).not.toHaveAttribute("aria-invalid", "true");
  });

  test("moves focus to the success heading after a valid payment", async ({ page }) => {
    await openPage(page, "examples/checkout", 1280, 900);
    await page.getByLabel("Name on card").fill("Ada Lovelace");
    await page.getByLabel("Card number").fill("4242 4242 4242 4242");
    await page.getByLabel("Expiry (MM/YY)").fill("08/28");
    await page.getByLabel("Security code").fill("123");
    await page.getByRole("button", { name: /^Pay / }).click();

    await expect(page.getByRole("heading", { name: /You.re all set/ })).toBeFocused();
    await expect(page.getByRole("button", { name: /^Pay / })).toHaveCount(0);
  });

  test("moves focus to the decline panel for the decline card", async ({ page }) => {
    await openPage(page, "examples/checkout", 1280, 900);
    await page.getByLabel("Name on card").fill("Ada Lovelace");
    await page.getByLabel("Card number").fill("4000 0000 0000 0002");
    await page.getByLabel("Expiry (MM/YY)").fill("08/28");
    await page.getByLabel("Security code").fill("123");
    await page.getByRole("button", { name: /^Pay / }).click();

    const alert = page.getByRole("alert").filter({ hasText: "Payment declined" });
    await expect(alert).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.querySelector("[role='alert']")?.textContent)
      )
      .toContain("Payment declined");
  });
});

test.describe("register team invalid submit focus", () => {
  test("moves focus to Team Name when Next is clicked empty", async ({ page }) => {
    await openPage(page, "demos/teams/new", 1280, 900);
    const next = page.getByRole("button", { name: "Next" });
    await next.click();

    const name = page.getByLabel("Team Name");
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Please fix the following:")).toBeVisible();
    await expect(page.getByText("Team name is required.")).toHaveCount(2);
    await expect(page.getByRole("heading", { name: "Car Setup" })).toHaveCount(0);
    await expect(next).not.toBeFocused();
  });

  test("still moves focus to the next step heading after a valid Next", async ({ page }) => {
    await openPage(page, "demos/teams/new", 1280, 900);
    await page.getByLabel("Team Name").fill("Scuderia Nova");
    await page.getByLabel("Base City").fill("Maranello");
    await page.getByLabel("Team Principal").fill("A. Rossi");
    await page.getByRole("button", { name: "Next" }).click();

    await expect(page.getByRole("heading", { name: "Car Setup" })).toBeFocused();
  });
});
