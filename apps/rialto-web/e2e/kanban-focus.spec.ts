/**
 * Keyboard focus on /examples/reservation-kanban. Moving a card to Checkout
 * unmounts its button. Focus must stay on a visible control so the next Tab
 * continues through unfinished cards instead of jumping to the footer.
 */
import { expect, test, type Page } from "@playwright/test";

const THEME_KEY = "mbe-theme-preference";
const CONSENT = JSON.stringify({
  consented: true,
  preferences: { essential: true, analytics: true, functional: true, marketing: true },
});

async function openKanban(page: Page, scheme: "light" | "dark") {
  await page.addInitScript(
    ({ themeKey, consent, theme }) => {
      localStorage.setItem(themeKey, theme);
      localStorage.setItem("rialto-cookie-consent", consent);
    },
    { themeKey: THEME_KEY, consent: CONSENT, theme: scheme }
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: scheme });
  await page.goto("examples/reservation-kanban");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
  await expect(page.getByRole("heading", { name: "Reservation Kanban" })).toBeVisible();
}

async function focusRingShadow(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return "";
    return getComputedStyle(el).boxShadow;
  });
}

for (const scheme of ["light", "dark"] as const) {
  test(`moving Luca to checkout focuses the next unfinished card (${scheme})`, async ({ page }) => {
    await openKanban(page, scheme);

    const luca = page.getByRole("button", { name: "Move to next stage → Luca Ferreira" });
    await luca.focus();
    await expect(luca).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(page.getByLabel("Checkout").getByText("Luca Ferreira")).toBeVisible();
    const sophie = page.getByRole("button", { name: "Move to next stage → Sophie Laurent" });
    await expect(sophie).toBeFocused();
    expect(await focusRingShadow(page)).not.toBe("none");

    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", { name: "Move to next stage → Tariq Al-Rashid" })
    ).toBeFocused();
    await expect(page.getByRole("link", { name: "mattbutlerengineering.com" })).not.toBeFocused();
  });

  test(`the last checkout arrival keeps a visible focus ring (${scheme})`, async ({ page }) => {
    await openKanban(page, scheme);

    const guests = [
      "Elena Marchetti",
      "James Whitfield",
      "Amara Okonkwo",
      "Luca Ferreira",
      "Sophie Laurent",
      "Tariq Al-Rashid",
    ];
    for (const guest of guests) {
      const button = page.getByRole("button", { name: `Move to next stage → ${guest}` });
      while (await button.count()) {
        await button.click();
      }
    }

    const lastCard = page.locator('[data-kanban-card="RES-2006"]');
    await expect(lastCard).toBeFocused();
    await expect(page.getByRole("button", { name: /Move to next stage/ })).toHaveCount(0);
    const shadow = await focusRingShadow(page);
    expect(shadow).not.toBe("none");
    expect(shadow.length).toBeGreaterThan(0);
  });
}
