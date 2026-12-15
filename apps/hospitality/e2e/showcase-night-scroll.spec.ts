import { test, expect } from "@playwright/test";

// The signed-out landing plays each night step's animation as it scrolls into
// view (#12292). Runs unauthenticated, like the logged-out case in auth.spec.ts.
test.describe("Showcase night — scroll playback", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("#prep lands on the 15:30 step and plays it; a later step plays when scrolled to", async ({
    page,
  }) => {
    await page.goto("#prep");
    await expect(page.getByTestId("login-prompt")).toBeVisible();

    const steps = page.getByTestId("night-step");
    await expect(steps).toHaveCount(9);

    const prep = steps.nth(1);
    await expect(prep).toHaveAttribute("id", "prep");
    await expect(prep).toHaveAttribute("data-playing", "");

    const guest = steps.nth(5);
    await expect(guest).not.toHaveAttribute("data-playing", "");
    await guest.scrollIntoViewIfNeeded();
    await expect(guest).toHaveAttribute("data-playing", "");
    await expect(prep).not.toHaveAttribute("data-playing", "");
  });
});
