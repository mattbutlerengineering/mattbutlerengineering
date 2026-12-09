/**
 * Keyboard walk of /demos/auth-flow. Next disables on the last step; if it
 * still holds focus, the browser parks focus on document.body and the next
 * Tab restarts at the top of the page. Focus must land on Reset instead.
 */
import { expect, test, type Page } from "@playwright/test";

const THEME_KEY = "mbe-theme-preference";
const CONSENT = JSON.stringify({
  consented: true,
  preferences: { essential: true, analytics: true, functional: true, marketing: true },
});

async function openAuthFlow(page: Page) {
  await page.addInitScript(
    ({ themeKey, consent }) => {
      localStorage.setItem(themeKey, "dark");
      localStorage.setItem("rialto-cookie-consent", consent);
    },
    { themeKey: THEME_KEY, consent: CONSENT }
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.goto("demos/auth-flow");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
}

test("moves focus to Reset when keyboard Next disables on the last step", async ({ page }) => {
  await openAuthFlow(page);

  const next = page.getByRole("button", { name: "Next", exact: true });
  const step = page.locator("[data-step-id]");
  await next.focus();
  await expect(next).toBeFocused();
  await expect(step).toHaveAttribute("data-step-id", "authorize");

  // Step ids are the stable marker (captions are copy). Next stays focused
  // and enabled until the silent-refresh step, where it disables.
  const stepsAfterStart = ["redirect", "code", "exchange", "tokens", "api-call", "refresh"];
  for (const stepId of stepsAfterStart) {
    await page.keyboard.press("Enter");
    await expect(step).toHaveAttribute("data-step-id", stepId);
    if (stepId !== "refresh") {
      await expect(next).toBeEnabled();
      await expect(next).toBeFocused();
    }
  }

  await expect(next).toBeDisabled();

  const reset = page.getByRole("button", { name: "Reset", exact: true });
  await expect(reset).toBeFocused();

  // Tab continues through the controls. Shift+Tab skips the disabled Next.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("switch", { name: "Simulate tampered state" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(reset).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeFocused();
});
