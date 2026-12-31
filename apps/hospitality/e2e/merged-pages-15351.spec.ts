import { test, expect } from "./fixtures.js";

test.describe("Owner decisions #15351 — merged pages, redirects, and language picker", () => {
  test("Dashboard stays reachable at /dashboard", async ({ mockedPage }) => {
    await mockedPage.goto("dashboard");
    await expect(mockedPage).toHaveURL(/\/dashboard$/);
    await expect(mockedPage.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  });

  test("Profile redirects to Settings#profile, omits developer session details, and language picker lives only in Settings", async ({
    mockedPage,
  }) => {
    await mockedPage.goto("profile");
    await expect(mockedPage).toHaveURL(/\/settings#profile$/);
    await expect(mockedPage.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    await expect(mockedPage.getByRole("button", { name: "Edit Profile" })).toBeVisible();
    await expect(mockedPage.getByRole("switch", { name: "Mute arrival chime" })).toBeVisible();
    await expect(mockedPage.getByText("Session active")).toHaveCount(0);

    // Language picker is present in Settings, not in the sidebar.
    await expect(
      mockedPage.getByRole("main").getByRole("combobox", { name: /Language/ })
    ).toBeVisible();
    await expect(mockedPage.getByRole("button", { name: /Language/ })).toHaveCount(0);
  });

  test("Terminology and availability guide redirect into one Help page with contents list", async ({
    mockedPage,
  }) => {
    await mockedPage.goto("terminology");
    await expect(mockedPage).toHaveURL(/\/help#terminology$/);
    await expect(mockedPage.getByRole("heading", { level: 1, name: "Help" })).toBeVisible();
    await expect(mockedPage.getByRole("navigation", { name: "On this page" })).toBeVisible();
    await expect(
      mockedPage.getByRole("heading", { level: 2, name: "How availability works" })
    ).toBeVisible();
    await expect(mockedPage.getByRole("heading", { level: 2, name: "Terminology" })).toBeVisible();

    await mockedPage.goto("help/availability");
    await expect(mockedPage).toHaveURL(/\/help#availability$/);
    await expect(mockedPage.getByRole("heading", { level: 1, name: "Help" })).toBeVisible();
  });

  test("Availability History redirects to Activity filtered to Availability", async ({
    mockedPage,
  }) => {
    await mockedPage.goto("availability/history");
    await expect(mockedPage).toHaveURL(/\/activity\?category=availability&preset=all$/);
    await expect(mockedPage.getByRole("heading", { level: 1, name: "Activity" })).toBeVisible();
    await expect(
      mockedPage.getByRole("button", { name: "Availability", pressed: true })
    ).toBeVisible();
  });
});
