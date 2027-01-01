import { test, expect } from "./fixtures.js";
// Screenshots saved to e2e/screenshots/{spec}-{state}.png on test run

test.describe("CF-2: Dashboard morning load", () => {
  test("dashboard page loads with heading", async ({ mockedPage }) => {
    await mockedPage.goto("dashboard");

    await expect(mockedPage.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    await mockedPage.screenshot({ path: "e2e/screenshots/dashboard-loaded.png", fullPage: true });
  });

  test("stats widgets render with mocked data", async ({ mockedPage }) => {
    await mockedPage.goto("dashboard");

    // Each tile is a group named by its label, so a value binds to its own label.
    // The number is there twice: the animated digits, and the text a screen reader gets.
    const figure = (name: string, value: string | RegExp) =>
      mockedPage.getByRole("group", { name }).getByText(value, { exact: true }).first();
    await expect(figure("Today's Reservations", "3")).toBeVisible();
    await expect(figure("Expected Covers", "12")).toBeVisible();
    // The 2-hour-window count depends on the wall clock (mocks re-date the
    // fixture reservations to *today*, so how many fall inside the window
    // varies with run time — run 29116937129 saw 1 where 29116315283 saw 2).
    // Assert a numeric render, not an exact value.
    await expect(figure("Upcoming (2 hrs)", /^\d+$/)).toBeVisible();
    await expect(figure("Cancellation Rate", /^\d+%$/)).toBeVisible();
    await mockedPage.screenshot({ path: "e2e/screenshots/dashboard-stats.png", fullPage: true });
  });

  test("Live Activity card is visible indicating SSE connection state", async ({ mockedPage }) => {
    await mockedPage.goto("dashboard");

    // The ActivityFeed always shows a "Live Activity" card heading
    await expect(mockedPage.getByText("Live Activity")).toBeVisible();
    await mockedPage.screenshot({ path: "e2e/screenshots/dashboard-activity.png", fullPage: true });
  });

  test("quick action buttons are visible", async ({ mockedPage }) => {
    await mockedPage.goto("dashboard");

    await expect(mockedPage.getByRole("button", { name: "Walk-in", exact: true })).toBeVisible();
    await expect(mockedPage.getByRole("button", { name: /View floor plans/i })).toBeVisible();
    await expect(mockedPage.getByRole("button", { name: /Guest Lookup/i })).toBeVisible();
  });

  test("deposit exposure widget renders with mocked deposit data", async ({ mockedPage }) => {
    await mockedPage.goto("dashboard");

    await expect(mockedPage.getByRole("heading", { name: "Deposit Exposure" })).toBeVisible();

    // Each value Text in DepositExposureWidget.tsx carries its own test id.
    await expect(mockedPage.getByTestId("deposit-at-risk-value")).toHaveText("2");
    await expect(mockedPage.getByTestId("deposit-no-show-exposure-value")).toHaveText("$75.00");

    await mockedPage.screenshot({
      path: "e2e/screenshots/dashboard-deposit-exposure.png",
      fullPage: true,
    });
  });

  test("stats API 500 — page renders error state without crashing", async ({ mockedPage }) => {
    // Register the 500 override AFTER mockedPage has set up the default mocks.
    // Playwright resolves routes LIFO, so this handler wins over the existing 200 mock.
    await mockedPage.route("**/api/v1/reservations?*", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: '{"error":"server error"}',
      })
    );

    await mockedPage.goto("dashboard");

    // Page must not crash — Dashboard heading still visible
    await expect(mockedPage.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    // Error banner with retry option renders. Scoped to the stats banner: the dashboard has
    // several independent sections, each with its own Retry banner when it fails.
    await expect(
      mockedPage
        .getByRole("alert")
        .filter({ hasText: "Couldn't load the dashboard." })
        .getByRole("button", { name: /retry/i })
    ).toBeVisible();
    await mockedPage.screenshot({ path: "e2e/screenshots/dashboard-error.png", fullPage: true });
  });
});
