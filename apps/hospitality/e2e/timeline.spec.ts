import type { Locator } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { pinClock } from "./helpers/pin-clock.js";
import { localDay } from "./local-day.js";
import { SERVER_ERROR_BODY } from "./problem-details.js";
// Screenshots saved to e2e/screenshots/{spec}-{state}.png on test run

/** ux.md Screen 2: the skeleton, never a spinner, inside a second of arriving. */
const SKELETON_DEADLINE_MS = 1_000;
/** Generous for a fetch the test itself releases once it is done observing the skeleton. */
const GRID_DEADLINE_MS = 2_000;

test.describe("CF-2: Timeline loads and displays reservations", () => {
  test("timeline page loads with grid", async ({ directEntryPage }) => {
    await directEntryPage.goto("timeline");

    await expect(directEntryPage.getByRole("heading", { name: "Timeline" })).toBeVisible();
    // Scoped to the stats row and exact: a bare `getByText("Live")` is a case-insensitive
    // *substring* match, so any guest whose name contains "live" (Oliver, Clive, Olivera) makes
    // it resolve to two nodes and strict-mode-fail on a spec that has nothing to do with them.
    await expect(
      directEntryPage.getByTestId("timeline-stats").getByText("Live", { exact: true })
    ).toBeVisible();
    await directEntryPage.screenshot({
      path: "e2e/screenshots/timeline-loaded.png",
      fullPage: true,
    });
  });

  test("timeline shows date navigation", async ({ directEntryPage }) => {
    await directEntryPage.goto("timeline");

    await expect(directEntryPage.getByRole("button", { name: /Previous day/i })).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: /Next day/i })).toBeVisible();
    await directEntryPage.screenshot({
      path: "e2e/screenshots/timeline-date-nav.png",
      fullPage: true,
    });
  });

  test("late-evening clock (23:30 local) still shows today's fixture reservations", async ({
    directEntryPage,
  }) => {
    // The mock re-dates fixtures to the runner's local day and the app filters on the
    // browser-local day; both must agree at 23:30, when the UTC date has already rolled
    // over west of Greenwich (P01 mock half, audit A1). Fix the browser clock before load.
    // `pinClock`, not `setFixedTime`: past midnight, 23:30 today is past the session's expiry.
    await pinClock(directEntryPage, new Date(`${localDay()}T23:30:00`));
    await directEntryPage.goto("timeline");

    await expect(directEntryPage.getByTestId("timeline-grid")).toBeVisible();
    await expect(directEntryPage.getByTestId("reservation-block-res_e2e_001")).toBeVisible();
  });
});

// Item 15's load axis: the grid area is rendered by fetch state alone, and the stats row is
// honest about not knowing ("—", "<label>, unavailable") without moving.
test.describe("Timeline load axis: skeleton, fetch failure, and no tables are three different screens", () => {
  test("shows the skeleton within 1 s while /tables is slow, and the stats row does not move when the numbers arrive", async ({
    directEntryPage,
  }) => {
    // Held open until the assertions below have actually observed the skeleton as the loading
    // state, rather than hoping a fixed delay was long enough — deterministic, and as fast as
    // the real assertions allow instead of paying a fixed 5 s wall-clock tax every run.
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await directEntryPage.route("**/api/v1/tables?*", async (route) => {
      await gate;
      await route.fallback();
    });
    await directEntryPage.goto("timeline");

    // The budget is the page's, not the chunk waterfall's: start it once the page has mounted.
    await expect(directEntryPage.getByTestId("date-navigation")).toBeVisible();
    await expect(directEntryPage.getByTestId("timeline-skeleton")).toBeVisible({
      timeout: SKELETON_DEADLINE_MS,
    });
    const stats = directEntryPage.getByTestId("timeline-stats");
    await expect(
      stats.getByRole("group", { name: "Reservations, unavailable", exact: true })
    ).toBeVisible();
    // "Offline" → "Live" reflows the row once the SSE state settles; measure after it has.
    await expect(stats.getByText("Live", { exact: true })).toBeVisible();
    const before = await stats.boundingBox();

    release();

    await expect(directEntryPage.getByTestId("timeline-grid")).toBeVisible({
      timeout: GRID_DEADLINE_MS,
    });
    await expect(directEntryPage.getByTestId("timeline-skeleton")).toHaveCount(0);
    await expect(stats.getByRole("group", { name: "Reservations", exact: true })).toBeVisible();
    const after = await stats.boundingBox();
    expect(after).toEqual(before);
  });

  test('tables 500 → "Couldn\'t load tonight." with Retry, Walk-in disabled and described, no grid', async ({
    directEntryPage,
  }) => {
    await directEntryPage.route("**/api/v1/tables?*", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: SERVER_ERROR_BODY })
    );
    await directEntryPage.goto("timeline");

    await expect(
      directEntryPage.getByRole("heading", { name: "Couldn't load tonight.", exact: true })
    ).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    const walkIn = directEntryPage
      .getByTestId("date-navigation")
      .getByRole("button", { name: "Walk-in", exact: true });
    await expect(walkIn).toBeDisabled();
    await expect(walkIn).toHaveAccessibleDescription(
      "Walk-ins need the tables loaded — Retry above."
    );
    await expect(directEntryPage.getByTestId("timeline-grid")).toHaveCount(0);
    await expect(directEntryPage.getByTestId("timeline-empty-night")).toHaveCount(0);
    await expect(
      directEntryPage.getByRole("heading", { name: "No tables yet.", exact: true })
    ).toHaveCount(0);
  });

  test('tables empty → "No tables yet." with the Floor Plan link, Walk-in enabled, no error surface', async ({
    directEntryPage,
  }) => {
    await directEntryPage.route("**/api/v1/tables?*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [],
          pagination: {
            page: 1,
            limit: 50,
            total: 0,
            totalPages: 0,
            hasNext: false,
            hasPrev: false,
          },
        }),
      })
    );
    await directEntryPage.goto("timeline");

    await expect(
      directEntryPage.getByRole("heading", { name: "No tables yet.", exact: true })
    ).toBeVisible();
    await expect(
      directEntryPage.getByRole("link", { name: "Floor plans", exact: true })
    ).toBeVisible();
    await expect(
      directEntryPage
        .getByTestId("date-navigation")
        .getByRole("button", { name: "Walk-in", exact: true })
    ).toBeEnabled();
    await expect(directEntryPage.getByTestId("timeline-empty-night")).toHaveCount(0);
    await expect(directEntryPage.getByRole("button", { name: "Retry", exact: true })).toHaveCount(
      0
    );
    await expect(
      directEntryPage.getByRole("heading", { name: "Couldn't load tonight.", exact: true })
    ).toHaveCount(0);
  });
});

// Item 16: the now-line is the browser's clock, the grid scrolls to it, and an empty book that
// loaded is a quiet night — never the same screen as a fetch that failed.
// The day is read inside each test (`localDay()`), never here: a `const` at describe scope is
// evaluated when Playwright collects the file, so a run that straddles local midnight computes
// one day at import and another at request time (#5279 item 3).
test.describe("Item 16: the now-line, scroll-to-now, and the quiet night", () => {
  const EMPTY_RESERVATIONS_BODY = JSON.stringify({
    data: [],
    pagination: { page: 1, limit: 50, total: 0, totalPages: 0, hasNext: false, hasPrev: false },
  });
  /** The grid's `scrollLeft` once scroll-to-now (ux.md Screen 5: a quarter of the way across) settles. */
  const expectedScrollLeft = (grid: Locator) =>
    grid.evaluate((el) => {
      const nowLine = el.querySelector<HTMLElement>('[data-testid="now-line"]');
      if (!nowLine) return null;
      const target = Math.max(0, parseFloat(nowLine.style.left) - el.clientWidth * 0.25);
      return Math.min(target, el.scrollWidth - el.clientWidth);
    });
  const expectScrolledToNow = async (grid: Locator) => {
    const expected = await expectedScrollLeft(grid);
    expect(expected).not.toBeNull();
    await expect
      .poll(async () =>
        Math.abs((await grid.evaluate((el) => el.scrollLeft)) - (expected as number))
      )
      .toBeLessThanOrEqual(1);
  };

  test("P01: at 20:00 local the now-line reads 8:00 PM and the grid scrolls to it", async ({
    directEntryPage,
  }) => {
    await directEntryPage.clock.setFixedTime(new Date(`${localDay()}T20:00:00`));
    await directEntryPage.goto("timeline");

    const nowLine = directEntryPage.getByTestId("now-line");
    await expect(nowLine).toBeVisible();
    await expect(nowLine).toContainText("8:00 PM");
    // Still today's page: no Today button, the fixture's blocks in place.
    await expect(
      directEntryPage
        .getByTestId("date-navigation")
        .getByRole("button", { name: "Today", exact: true })
    ).toHaveCount(0);
    await expect(directEntryPage.getByTestId("reservation-block-res_e2e_001")).toBeVisible();
    await expectScrolledToNow(directEntryPage.getByTestId("timeline-grid"));
  });

  test("P01: at 14:00 local the now-line reads 2:00 PM, six hours to the left of 8:00 PM", async ({
    directEntryPage,
  }) => {
    await directEntryPage.clock.setFixedTime(new Date(`${localDay()}T14:00:00`));
    await directEntryPage.goto("timeline");

    const nowLine = directEntryPage.getByTestId("now-line");
    await expect(nowLine).toBeVisible();
    await expect(nowLine).toContainText("2:00 PM");
    // Desktop grid: 120 px table column + 3 hours × 120 px since the 11 AM column.
    await expect(nowLine).toHaveCSS("left", "480px");
  });

  test("no now-line on another date; Today brings it back and re-scrolls to it", async ({
    directEntryPage,
  }) => {
    const today = localDay();
    await directEntryPage.clock.setFixedTime(new Date(`${today}T20:00:00`));
    await directEntryPage.goto(`timeline?date=${localDay(1)}`);

    const grid = directEntryPage.getByTestId("timeline-grid");
    await expect(grid).toBeVisible();
    await expect(directEntryPage.getByTestId("now-line")).toHaveCount(0);

    await directEntryPage
      .getByTestId("date-navigation")
      .getByRole("button", { name: "Today", exact: true })
      .click();
    await expect(directEntryPage).toHaveURL(new RegExp(`[?&]date=${today}`));
    await expect(directEntryPage.getByTestId("now-line")).toBeVisible();
    await expectScrolledToNow(grid);
  });

  test("tonight with tables and no reservations: the quiet night over the rows, its Walk-in opens the dialog", async ({
    directEntryPage,
  }) => {
    await directEntryPage.route("**/api/v1/reservations?*", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: EMPTY_RESERVATIONS_BODY })
    );
    await directEntryPage.goto("timeline");

    const quietNight = directEntryPage.getByTestId("timeline-empty-night");
    await expect(quietNight).toBeVisible();
    await expect(
      quietNight.getByRole("heading", { name: "Quiet so far.", exact: true })
    ).toBeVisible();
    // The rows stay underneath — the Host can still read the floor.
    await expect(directEntryPage.getByTestId("table-row-tbl_e2e_001")).toBeVisible();
    // Filtered by title: DashboardLayout's session Banner is also role=alert in CI.
    const noAlert = directEntryPage
      .getByRole("alert")
      .filter({ hasText: "Couldn't load tonight's reservations." });
    await expect(noAlert).toHaveCount(0);

    await quietNight.getByRole("button", { name: "Walk-in", exact: true }).click();
    await expect(directEntryPage.getByRole("dialog", { name: "Seat walk-in" })).toBeVisible();
  });

  test("tables with reservations sort to the top; empty nights keep default priority order (#13671)", async ({
    directEntryPage,
  }) => {
    await directEntryPage.goto("timeline");
    const rowIds = () =>
      directEntryPage
        .getByTestId(/^table-row-/)
        .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));

    // Fixture priorities descend tbl_e2e_005 → tbl_e2e_001; only tbl_e2e_005 has no reservation.
    await expect
      .poll(rowIds)
      .toEqual([
        "table-row-tbl_e2e_004",
        "table-row-tbl_e2e_003",
        "table-row-tbl_e2e_002",
        "table-row-tbl_e2e_001",
        "table-row-tbl_e2e_005",
      ]);

    // On an empty night, original priority order is preserved unchanged.
    await directEntryPage.route("**/api/v1/reservations?*", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: EMPTY_RESERVATIONS_BODY })
    );
    await directEntryPage.goto("timeline");
    await expect(directEntryPage.getByTestId("timeline-empty-night")).toBeVisible();
    await expect
      .poll(rowIds)
      .toEqual([
        "table-row-tbl_e2e_005",
        "table-row-tbl_e2e_004",
        "table-row-tbl_e2e_003",
        "table-row-tbl_e2e_002",
        "table-row-tbl_e2e_001",
      ]);
  });

  test("another date with no reservations: the other-date quiet night, Back to today returns to today", async ({
    directEntryPage,
  }) => {
    const today = localDay();
    await directEntryPage.goto(`timeline?date=${localDay(1)}`);

    const quietNight = directEntryPage.getByTestId("timeline-empty-night");
    await expect(quietNight).toBeVisible();
    await expect(
      quietNight.getByRole("heading", { name: /^Nothing on the book for / })
    ).toBeVisible();
    await expect(quietNight.getByRole("button", { name: "Walk-in", exact: true })).toHaveCount(0);

    await quietNight.getByRole("button", { name: "Back to today" }).click();
    await expect(directEntryPage).toHaveURL(new RegExp(`[?&]date=${today}`));
    await expect(directEntryPage.getByTestId("reservation-block-res_e2e_001")).toBeVisible();
    await expect(quietNight).toHaveCount(0);
  });

  test("reservations 500 with tables loaded: the load banner beside the grid, never a quiet night", async ({
    directEntryPage,
  }) => {
    await directEntryPage.route("**/api/v1/reservations?*", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: SERVER_ERROR_BODY })
    );
    await directEntryPage.goto("timeline");

    await expect(directEntryPage.getByTestId("timeline-grid")).toBeVisible();
    // Filtered by title: DashboardLayout's session Banner is also role=alert in CI.
    const alert = directEntryPage
      .getByRole("alert")
      .filter({ hasText: "Couldn't load tonight's reservations." });
    await expect(alert).toContainText("Couldn't load tonight's reservations.");
    await expect(directEntryPage.getByTestId("timeline-empty-night")).toHaveCount(0);
  });
});
