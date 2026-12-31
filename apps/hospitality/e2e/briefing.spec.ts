import type { Page } from "@playwright/test";
import { buildBriefingTableFixture } from "./api-mocks.js";
import { test, expect } from "./fixtures.js";
import { atLocal, localDay } from "./local-day.js";
import { SERVER_ERROR_BODY } from "./problem-details.js";

/**
 * Tonight's Service (Briefing) — ux.md Screen 1 / audit A2 + A10.
 *
 * `/api/v1/briefing` is not part of `mockApi`, so each test mounts its own route. Fixtures are
 * built on the runner's local day and the browser clock is pinned to 20:00 local, so a booking at
 * 17:30 local sits past the UTC rollover west of Greenwich — the exact case A2 measured.
 */

// `day` is threaded in rather than read from a module-scope const: a const here is evaluated
// when Playwright collects the file, so a run straddling local midnight builds the fixtures on
// one day and requests them on the next (#5279 item 3).
function briefingEntry(
  day: string,
  id: string,
  startLocal: string,
  guestName: string,
  guest: Record<string, unknown>,
  extra: Record<string, unknown> = {}
) {
  const at = (hhmm: string) => atLocal(hhmm, day);
  return {
    id,
    date: day,
    startTime: at(startLocal),
    endTime: at(startLocal.replace(/^(\d{2})/, (h) => String(Number(h) + 1).padStart(2, "0"))),
    partySize: 2,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName,
    guestId: `gst_${id}`,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "tbl_e2e_001",
    table: buildBriefingTableFixture(),
    venueId: "ven_e2e_001",
    createdAt: at("00:00"),
    updatedAt: at("00:00"),
    guest: {
      id: `gst_${id}`,
      name: guestName,
      lastVisit: null,
      notes: null,
      staffNotes: [],
      communicationPreference: null,
      ...guest,
    },
    ...extra,
  };
}

function tonight(day: string): unknown[] {
  return [
    briefingEntry(day, "early", "17:30", "Early Guest", {
      visitCount: 1,
      dietaryRestrictions: null,
      tags: null,
    }),
    briefingEntry(
      day,
      "dinner",
      "18:30",
      "Priya Shah",
      {
        visitCount: 12,
        dietaryRestrictions: ["shellfish allergy", "vegetarian"],
        tags: ["VIP", "wine-club"],
      },
      { occasion: "anniversary", partySize: 4 }
    ),
    briefingEntry(day, "late", "21:00", "Jordan Lee", {
      visitCount: 1,
      dietaryRestrictions: null,
      tags: [],
    }),
  ];
}

async function openBriefing(page: Page, entries?: unknown[]): Promise<void> {
  const day = localDay();
  await page.route("**/api/v1/briefing?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: entries ?? tonight(day) }),
    })
  );
  await page.clock.setFixedTime(new Date(`${day}T20:00:00`));
  await page.goto("briefing");
  await expect(page.getByRole("heading", { name: "Tonight's Service", level: 1 })).toBeVisible();
}

test.describe("Briefing: Tonight's Service", () => {
  test("buckets on the local hour and prints times from the shared formatter (A2)", async ({
    mockedPage,
  }) => {
    await openBriefing(mockedPage);

    // Segments match on the leading word only. Early/Dinner/Late is the stable
    // vocabulary; the parenthesised hours beside it are copy that has already
    // drifted from the bucketing once (#5276), so an exact-text locator turns
    // any future copy edit into a red E2E. BriefingPage.test.tsx owns the exact
    // wording (against a mocked SegmentedControl); this spec owns the filtering
    // behaviour against the real one, which renders role=radio and no test id.
    // The leading word holds at every width: a phone prints "6–9 PM" but keeps
    // the full label as the radio's accessible name, which is what `name`
    // matches (#10238).
    // All: three parties, no leading zeros.
    await expect(mockedPage.getByText("5:30 PM", { exact: true })).toBeVisible();
    await expect(mockedPage.getByText("6:30 PM", { exact: true })).toBeVisible();
    await expect(mockedPage.getByText("9:00 PM", { exact: true })).toBeVisible();

    await mockedPage.getByRole("radio", { name: /^Early/ }).click();
    await expect(mockedPage.getByText("Early Guest")).toBeVisible();
    await expect(mockedPage.getByText("Priya Shah")).toHaveCount(0);
    await expect(mockedPage.getByText("Jordan Lee")).toHaveCount(0);

    await mockedPage.getByRole("radio", { name: /^Dinner/ }).click();
    await expect(mockedPage.getByText("Priya Shah")).toBeVisible();
    await expect(mockedPage.getByText("Early Guest")).toHaveCount(0);

    await mockedPage.getByRole("radio", { name: /^Late/ }).click();
    await expect(mockedPage.getByText("Jordan Lee")).toBeVisible();
    await expect(mockedPage.getByText("Priya Shah")).toHaveCount(0);
    await mockedPage.screenshot({ path: "e2e/screenshots/briefing-late.png", fullPage: true });
  });

  test("shows the VIP badge and tags only the allergy red (A10)", async ({ mockedPage }) => {
    await openBriefing(mockedPage);

    await expect(mockedPage.getByText("VIP", { exact: true })).toBeVisible();
    await expect(mockedPage.getByText("wine-club")).toHaveCount(0);
    await expect(mockedPage.getByText("Allergy: shellfish allergy")).toBeVisible();
    await expect(mockedPage.getByText("vegetarian", { exact: true })).toBeVisible();
    await expect(mockedPage.getByText("shellfish allergy", { exact: true })).toHaveCount(0);
  });

  test("breadcrumb reads Tonight's Service, not Details (A10.4)", async ({ mockedPage }) => {
    await openBriefing(mockedPage);

    const breadcrumb = mockedPage.getByRole("navigation", { name: "Breadcrumb" });
    await expect(breadcrumb.getByText("Tonight's Service")).toBeVisible();
    await expect(breadcrumb.getByText("Details")).toHaveCount(0);
  });

  test("500 → titled alert with the house sentence, Retry recovers without a reload (B1)", async ({
    mockedPage,
  }) => {
    const day = localDay();
    let failing = true;
    await mockedPage.route("**/api/v1/briefing?*", (route) =>
      failing
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: SERVER_ERROR_BODY,
          })
        : route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ data: tonight(day) }),
          })
    );
    await mockedPage.clock.setFixedTime(new Date(`${day}T20:00:00`));
    await mockedPage.goto("briefing");

    // Filtered by title: DashboardLayout's session Banner is also role=alert when a real Auth0
    // session hiccups in CI, and an unfiltered getByRole would strict-mode against it.
    const alert = mockedPage
      .getByRole("alert")
      .filter({ hasText: "Couldn't load tonight's briefing." });
    await expect(alert).toContainText("Couldn't load tonight's briefing.");
    await expect(alert).toContainText(
      "The reservations service hit a snag. Try again in a moment."
    );
    await expect(mockedPage.getByText(/failed: 500/)).toHaveCount(0);
    // Segments stay operable beside the banner.
    await expect(mockedPage.getByRole("radio", { name: "All", exact: true })).toBeVisible();

    failing = false;
    await alert.getByRole("button", { name: "Retry" }).click();

    await expect(mockedPage.getByText("Priya Shah")).toBeVisible();
    await expect(alert).toHaveCount(0);
    await expect(
      mockedPage.getByRole("status").filter({ hasText: /^Briefing for .* loaded\.$/ })
    ).toBeVisible();
  });
});
