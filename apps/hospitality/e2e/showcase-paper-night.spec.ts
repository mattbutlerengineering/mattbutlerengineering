import { test, expect } from "@playwright/test";

// The signed-out landing opens on a paper street that plays one night on its
// own clock (ADR-070). Scrolling never moves that clock or changes the page's
// light. Runs unauthenticated, like the logged-out case in auth.spec.ts.
test.describe("Showcase night — the paper hero", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("opens on the afternoon, and an hour button glides the clock there", async ({ page }) => {
    await page.goto("");
    const hero = page.getByTestId("paper-night");
    await expect(hero.getByRole("heading", { level: 1 })).toHaveText("Tonight, handled.");
    await expect(hero.getByText("15:00", { exact: true }).first()).toBeVisible();

    await hero.getByRole("button", { name: "19:30, The rush" }).click();
    await expect(hero.getByRole("button", { name: "19:30, The rush" })).toHaveAttribute(
      "aria-current",
      "step"
    );
    // The caption swaps once the glide settles; a slow CI frame rate stretches the clock.
    await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
      "See the whole room on one screen.",
      { timeout: 15_000 }
    );
  });

  test("keeps the one Sign In button the auth flow relies on", async ({ page }) => {
    await page.goto("");
    await expect(page.getByTestId("login-prompt")).toBeVisible();
    await expect(page.getByRole("button", { name: /sign in/i })).toHaveCount(1);
  });

  test("scrolling rests the hero and leaves the page's light alone", async ({ page }) => {
    await page.goto("");
    const hero = page.getByTestId("paper-night");
    const landing = page.getByTestId("login-prompt");
    const theme = await landing.getAttribute("data-theme");
    await expect(hero).not.toHaveAttribute("data-paused", "");

    await page
      .getByRole("region", { name: "The last table leaves. The night adds up." })
      .scrollIntoViewIfNeeded();
    await expect(hero).toHaveAttribute("data-paused", "");
    await expect(landing).toHaveAttribute("data-theme", theme ?? "light");

    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(hero).not.toHaveAttribute("data-paused", "");
  });

  test("Pause stops the night, and Play starts it again", async ({ page }) => {
    await page.goto("");
    const hero = page.getByTestId("paper-night");
    await hero.getByRole("button", { name: "Pause" }).click();
    await expect(hero).toHaveAttribute("data-paused", "");
    const play = hero.getByRole("button", { name: "Play" });
    await expect(play).toBeVisible();
    await expect(play).not.toHaveAttribute("aria-pressed");

    await hero.getByRole("button", { name: "Play" }).click();
    await expect(hero).not.toHaveAttribute("data-paused", "");
  });

  test("#prep lands on the prep scene and takes focus", async ({ page }) => {
    await page.goto("#prep");
    await expect(page.getByTestId("login-prompt")).toBeVisible();
    const prep = page.getByRole("region", { name: "Walk in already knowing the room." });
    await expect(prep).toBeInViewport();
    await expect(prep).toBeFocused();
  });

  test("the call to action scrolls to the first scene", async ({ page }) => {
    await page.goto("");
    await page.getByRole("link", { name: "Start the night" }).click();
    await expect(
      page.getByRole("region", { name: "Walk in already knowing the room." })
    ).toBeInViewport();
  });

  test.describe("with reduced motion", () => {
    test.use({ reducedMotion: "reduce" });

    test("stays on the first scene until the visitor plays it", async ({ page }) => {
      await page.goto("");
      const hero = page.getByTestId("paper-night");
      await expect(hero).toHaveAttribute("data-reduced", "");
      await expect(hero.getByRole("button", { name: "Play" })).toBeVisible();
      await expect(hero.getByRole("heading", { level: 1 })).toHaveText("Tonight, handled.");

      await hero.getByRole("button", { name: "Close" }).click();
      await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
        "The last table leaves. The night adds up."
      );
    });
  });
});
