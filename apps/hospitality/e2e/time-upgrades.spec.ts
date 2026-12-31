import { test, expect } from "./fixtures.js";
import type { Page } from "@playwright/test";

const TABLET_VIEWPORT = { width: 820, height: 1180 };

interface MockState {
  mode: "DISABLED" | "OBSERVATION" | "ACTIVE";
  changes: Array<Record<string, unknown>>;
  report: Record<string, unknown>;
}

async function mockTimeUpgrades(page: Page, state: MockState) {
  await page.route(/\/api\/v1\/venues\/[^/?]+\/time-upgrades\/settings(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          venueId: "venue-1",
          timeUpgradeMode: state.mode,
          canManage: true,
          canPause: true,
          activeAuthorizations: state.changes.filter((c) => c.status === "ACTIVE").length,
          pendingNotifications: state.changes.filter(
            (c) => (c.notification as { status?: string } | null)?.status === "PENDING"
          ).length,
          failedNotifications: state.changes.filter(
            (c) => (c.notification as { status?: string } | null)?.status === "FAILED"
          ).length,
          updatedAt: new Date().toISOString(),
        },
      }),
    });
  });

  await page.route(/\/api\/v1\/venues\/[^/?]+\/time-upgrades\/mode(\?.*)?$/, async (route) => {
    const body = route.request().postDataJSON() as { timeUpgradeMode: MockState["mode"] };
    state.mode = body.timeUpgradeMode;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          venueId: "venue-1",
          timeUpgradeMode: state.mode,
          canManage: true,
          canPause: true,
          activeAuthorizations: 1,
          pendingNotifications: 0,
          failedNotifications: 0,
          updatedAt: new Date().toISOString(),
        },
      }),
    });
  });

  await page.route(/\/api\/v1\/venues\/[^/?]+\/time-upgrades\/changes(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: state.changes }),
    });
  });

  await page.route(/\/api\/v1\/venues\/[^/?]+\/time-upgrades\/report(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: state.report }),
    });
  });

  await page.route(/\/api\/v1\/reservations\/[^/?]+\/events(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [], nextCursor: null }),
    });
  });
}

function emptyReport(mode: MockState["mode"]) {
  return {
    venueId: "venue-1",
    from: "2026-07-10",
    to: "2026-07-10",
    timeUpgradeMode: mode,
    preferredTimeMatches: {
      moved: 0,
      observedMatch: 0,
      observedNoMatch: 0,
      noMatch: 0,
      stale: 0,
      skippedRecursion: 0,
    },
    directFills: 0,
    subsequentReservations: 0,
    futureRequestOffers: 0,
    futureRequestClaims: 0,
    futureRequestCompletedCovers: 0,
    completedCovers: { total: 0, upgraded: 0, direct: 0, subsequent: 0 },
    authorizations: { active: 0, consumed: 0, withdrawn: 0, expired: 0 },
    notifications: { pending: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 },
    byServiceDate: [],
  };
}

test.describe("Reservation time upgrades — tablet host & operator controls (#13124)", () => {
  test.use({ viewport: TABLET_VIEWPORT });

  test("settings card displays active mode and pauses moves cleanly on tablet", async ({
    mockedPage,
  }) => {
    const state: MockState = {
      mode: "ACTIVE",
      changes: [],
      report: emptyReport("ACTIVE"),
    };
    await mockTimeUpgrades(mockedPage, state);

    await mockedPage.goto("settings?section=booking");

    const badge = mockedPage.getByTestId("time-upgrade-mode-badge");
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText("Pilot active");

    await mockedPage.getByTestId("time-upgrade-pause-button").click();
    await expect(badge).toHaveText("Disabled");

    const overflow = await mockedPage.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(overflow).toBe(false);
  });

  test("timeline shows empty state and live changed-reservation drawer on tablet", async ({
    mockedPage,
  }) => {
    const state: MockState = {
      mode: "ACTIVE",
      changes: [],
      report: emptyReport("ACTIVE"),
    };
    await mockTimeUpgrades(mockedPage, state);

    await mockedPage.goto("timeline");

    const bar = mockedPage.getByTestId("time-upgrade-status-bar");
    await expect(bar).toBeVisible();
    await expect(mockedPage.getByTestId("timeline-time-upgrade-mode")).toHaveText("Pilot active");

    await mockedPage.getByTestId("time-upgrade-changes-trigger").click();
    await expect(mockedPage.getByText("No time-upgrade changes")).toBeVisible();
    await mockedPage.keyboard.press("Escape");

    // Simulate a live update arriving and refetching changed reservations
    state.changes = [
      {
        authorizationId: "auth-1",
        reservationId: "res-1",
        serviceDate: "2026-07-10",
        status: "CONSUMED",
        originalStartTime: "2026-07-10T23:30:00.000Z",
        originalEndTime: "2026-07-11T01:00:00.000Z",
        currentStartTime: "2026-07-10T22:00:00.000Z",
        currentEndTime: "2026-07-10T23:30:00.000Z",
        targetStartTime: "2026-07-10T22:00:00.000Z",
        targetEndTime: "2026-07-10T23:30:00.000Z",
        targetLocalTime: "18:00",
        ianaTimezone: "America/New_York",
        partySize: 4,
        durationMinutes: 90,
        originalTableId: "tbl-orig",
        currentTableId: "tbl-early",
        reservationStatus: "CONFIRMED",
        reason: "time_upgrade_moved",
        detailReason: null,
        changedAt: "2026-07-10T19:00:00.000Z",
        consistent: true,
        notification: {
          status: "PENDING",
          attempts: 0,
          lastError: null,
          sentAt: null,
          updatedAt: "2026-07-10T19:00:00.000Z",
        },
      },
    ];

    await mockedPage.reload();
    await mockedPage.getByTestId("time-upgrade-changes-trigger").click();
    const changesList = mockedPage.getByTestId("time-upgrade-changes-list");
    await expect(changesList).toBeVisible();
    await expect(changesList.getByText("Moved earlier")).toBeVisible();
    await expect(changesList.getByText("Notice pending")).toBeVisible();

    await mockedPage.keyboard.press("Escape");
    await mockedPage.getByTestId("timeline-time-upgrade-pause").click();
    await expect(mockedPage.getByTestId("timeline-time-upgrade-mode")).toHaveText("Disabled");

    const overflow = await mockedPage.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(overflow).toBe(false);
  });

  test("night summary shows disjoint pilot outcomes on tablet", async ({ mockedPage }) => {
    const state: MockState = {
      mode: "ACTIVE",
      changes: [],
      report: {
        ...emptyReport("ACTIVE"),
        preferredTimeMatches: {
          moved: 2,
          observedMatch: 1,
          observedNoMatch: 0,
          noMatch: 1,
          stale: 0,
          skippedRecursion: 0,
        },
        directFills: 5,
        subsequentReservations: 1,
        completedCovers: { total: 18, upgraded: 6, direct: 10, subsequent: 2 },
        authorizations: { active: 3, consumed: 2, withdrawn: 1, expired: 0 },
        notifications: { pending: 1, processing: 0, sent: 1, failed: 0, cancelled: 0 },
      },
    };
    await mockTimeUpgrades(mockedPage, state);

    await mockedPage.goto("night");

    const report = mockedPage.getByTestId("time-upgrade-pilot-report");
    await expect(report).toBeVisible();
    await expect(report.getByText("Preferred-time moves", { exact: true })).toBeVisible();
    await expect(report.getByText("Direct fills", { exact: true })).toBeVisible();
    await expect(report.getByText("Subsequent reservations", { exact: true })).toBeVisible();
    await expect(report.getByText("Total completed covers", { exact: true })).toBeVisible();
  });
});
