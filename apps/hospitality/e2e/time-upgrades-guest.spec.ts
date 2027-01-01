import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { createProblemDetails } from "@mbe/types";
import { localDay } from "./local-day.js";
import { setCheckbox } from "./helpers/choose-radio.js";

const MANAGE_TOKEN = "e2e-time-upgrade-token";
const VENUE_SLUG = "e2e-test-bistro";
const SERVICE_DATE = localDay(7);

// Future date 7 days out at 19:30 and 18:30 in America/New_York
function nyInstantIso(serviceDate: string, hour: number, minute: number): string {
  const noonUtc = new Date(`${serviceDate}T12:00:00.000Z`);
  const nyHourAtNoon = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(noonUtc)
  );
  const utcOffsetHours = 12 - nyHourAtNoon;
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return new Date(
    Date.parse(`${serviceDate}T${hh}:${mm}:00.000Z`) + utcOffsetHours * 3_600_000
  ).toISOString();
}

const ORIGINAL_START = nyInstantIso(SERVICE_DATE, 19, 30);
const ORIGINAL_END = nyInstantIso(SERVICE_DATE, 21, 0);
const TARGET_START = nyInstantIso(SERVICE_DATE, 18, 30);
const TARGET_END = nyInstantIso(SERVICE_DATE, 20, 0);
const CUTOFF_AT = nyInstantIso(SERVICE_DATE, 17, 30);

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  );
  expect(overflow).toBe(false);
}

async function mockCommonManageDeps(page: Page) {
  await page.route("**/public/v1/reservations/manage/invite", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: { invited: false, confirmed: 0, declined: 0, partySize: 2 },
      }),
    })
  );
}

function makeAuth(status: "ACTIVE" | "WITHDRAWN" | "EXPIRED" | "CONSUMED", version = 1) {
  return {
    id: "rtua_e2e_1",
    venueId: "ven_e2e_001",
    reservationId: "res_e2e_tu_001",
    status,
    explicitOptIn: true,
    serviceDate: SERVICE_DATE,
    originalStartTime: ORIGINAL_START,
    originalEndTime: ORIGINAL_END,
    targetStartTime: TARGET_START,
    targetEndTime: TARGET_END,
    targetLocalTime: "18:30",
    ianaTimezone: "America/New_York",
    partySize: 2,
    durationMinutes: 90,
    version,
    authorizedAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: CUTOFF_AT,
    withdrawnAt: status === "WITHDRAWN" ? new Date().toISOString() : null,
    withdrawalReason: null,
    expiredAt: status === "EXPIRED" ? new Date().toISOString() : null,
    expiredReason: status === "EXPIRED" ? "cutoff" : null,
    consumedAt: status === "CONSUMED" ? new Date().toISOString() : null,
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function makeManageResponse(opts: {
  startTime?: string;
  endTime?: string;
  status?: "CONFIRMED" | "CANCELLED";
  timeUpgrade: {
    status: "active" | "withdrawn" | "expired" | "moved";
    originalStartTime: string;
    originalEndTime: string;
    targetStartTime: string;
    targetEndTime: string;
    targetLocalTime: string;
    ianaTimezone: string;
    changedAt: string;
  } | null;
  eligible: boolean;
  reason?: string;
}) {
  return {
    data: {
      reservation: {
        id: "res_e2e_tu_001",
        date: SERVICE_DATE,
        startTime: opts.startTime ?? ORIGINAL_START,
        endTime: opts.endTime ?? ORIGINAL_END,
        partySize: 2,
        guestName: "Time Upgrade Guest",
        guestEmail: "guest@example.com",
        status: opts.status ?? "CONFIRMED",
        notes: null,
      },
      venue: {
        id: "ven_e2e_001",
        name: "E2E Test Bistro",
        slug: VENUE_SLUG,
        ianaTimezone: "America/New_York",
        tonightNote: null,
      },
      timeUpgrade: opts.timeUpgrade,
      timeUpgradeEligibility: {
        eligible: opts.eligible,
        ...(opts.reason ? { reason: opts.reason } : {}),
        cutoffAt: CUTOFF_AT,
        notificationChannels: ["email", "sms"],
      },
    },
  };
}

test.describe("Reservation time upgrades — guest UI (#13120)", () => {
  test("mobile 375px: guest opts in explicitly with unchecked checkbox and zero overflow", async ({
    directEntryPage,
  }) => {
    await directEntryPage.setViewportSize({ width: 375, height: 812 });
    await mockCommonManageDeps(directEntryPage);

    let enrolled = false;
    await directEntryPage.route("**/public/v1/reservations/manage/time-upgrade*", (route) => {
      if (route.request().method() === "POST") {
        enrolled = true;
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({ data: makeAuth("ACTIVE", 1) }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            active: enrolled ? makeAuth("ACTIVE", 1) : null,
            history: enrolled ? [makeAuth("ACTIVE", 1)] : [],
          },
        }),
      });
    });

    await directEntryPage.route("**/public/v1/reservations/manage?*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          makeManageResponse({
            eligible: true,
            timeUpgrade: enrolled
              ? {
                  status: "active",
                  originalStartTime: ORIGINAL_START,
                  originalEndTime: ORIGINAL_END,
                  targetStartTime: TARGET_START,
                  targetEndTime: TARGET_END,
                  targetLocalTime: "18:30",
                  ianaTimezone: "America/New_York",
                  changedAt: new Date().toISOString(),
                }
              : null,
          })
        ),
      })
    );

    await directEntryPage.goto(`reservations/manage?token=${MANAGE_TOKEN}`);
    const card = directEntryPage.getByTestId("time-upgrade-card");
    await expect(card).toBeVisible();
    await expectNoHorizontalOverflow(directEntryPage);

    const checkbox = card.getByRole("checkbox");
    await expect(checkbox).not.toBeChecked();

    const trigger = card.getByRole("combobox");
    await trigger.click();
    await directEntryPage.getByRole("option", { name: /6:30\s?PM/i }).click();

    const saveButton = card.getByRole("button", { name: "Save time-upgrade request" });
    await expect(saveButton).toBeDisabled();

    await setCheckbox(card, checkbox, /^I authorize one automatic move/, true);
    await expect(saveButton).toBeEnabled();
    await saveButton.click();

    await expect(card.getByTestId("time-upgrade-status-badge")).toHaveText("Active");
    await expectNoHorizontalOverflow(directEntryPage);
  });

  test("desktop: handles withdrawal racing an already-committed move (409) by refreshing", async ({
    directEntryPage,
  }) => {
    await directEntryPage.setViewportSize({ width: 1280, height: 720 });
    await mockCommonManageDeps(directEntryPage);

    let moved = false;
    await directEntryPage.route("**/public/v1/reservations/manage/time-upgrade/*", (route) => {
      if (route.request().method() === "DELETE") {
        moved = true;
        return route.fulfill({
          status: 409,
          contentType: "application/problem+json",
          body: JSON.stringify({
            ...createProblemDetails(
              409,
              "Already Used",
              "This authorization has already been consumed"
            ),
            code: "TIME_UPGRADE_ALREADY_CONSUMED",
          }),
        });
      }
      return route.fallback();
    });
    await directEntryPage.route("**/public/v1/reservations/manage/time-upgrade", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            active: moved ? null : makeAuth("ACTIVE", 2),
            history: [makeAuth(moved ? "CONSUMED" : "ACTIVE", 2)],
          },
        }),
      })
    );
    await directEntryPage.route("**/public/v1/reservations/manage?*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          makeManageResponse({
            startTime: moved ? TARGET_START : ORIGINAL_START,
            endTime: moved ? TARGET_END : ORIGINAL_END,
            eligible: !moved,
            timeUpgrade: {
              status: moved ? "moved" : "active",
              originalStartTime: ORIGINAL_START,
              originalEndTime: ORIGINAL_END,
              targetStartTime: TARGET_START,
              targetEndTime: TARGET_END,
              targetLocalTime: "18:30",
              ianaTimezone: "America/New_York",
              changedAt: new Date().toISOString(),
            },
          })
        ),
      })
    );

    await directEntryPage.goto(`reservations/manage?token=${MANAGE_TOKEN}`);
    const card = directEntryPage.getByTestId("time-upgrade-card");
    await expect(card.getByTestId("time-upgrade-status-badge")).toHaveText("Active");

    await card.getByRole("button", { name: "Withdraw request" }).click();
    await directEntryPage
      .getByRole("alertdialog")
      .getByRole("button", { name: "Withdraw request" })
      .click();

    const movedNotice = directEntryPage.getByTestId("manage-time-upgrade-notice");
    await expect(movedNotice).toBeVisible();
    await expect(movedNotice.getByTestId("time-upgrade-status-badge")).toHaveText("Moved");
    await expect(movedNotice.getByRole("alert")).toContainText(
      /already moved to the earlier time/i
    );
  });

  test("preserves reservation details on network failure during enrollment", async ({
    directEntryPage,
  }) => {
    await mockCommonManageDeps(directEntryPage);

    await directEntryPage.route("**/public/v1/reservations/manage/time-upgrade*", (route) => {
      if (route.request().method() === "POST") {
        return route.abort("failed");
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { active: null, history: [] } }),
      });
    });
    await directEntryPage.route("**/public/v1/reservations/manage?*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(makeManageResponse({ eligible: true, timeUpgrade: null })),
      })
    );

    await directEntryPage.goto(`reservations/manage?token=${MANAGE_TOKEN}`);
    const card = directEntryPage.getByTestId("time-upgrade-card");
    await card.getByRole("combobox").click();
    await directEntryPage.getByRole("option", { name: /6:30\s?PM/i }).click();
    await setCheckbox(card, card.getByRole("checkbox"), /^I authorize one automatic move/, true);
    await card.getByRole("button", { name: "Save time-upgrade request" }).click();

    await expect(card.getByRole("alert")).toContainText(
      /could not save your time-upgrade request/i
    );
    await expect(directEntryPage.getByText("Time Upgrade Guest")).toBeVisible();
    await expect(directEntryPage.getByText(/7:30\s?PM/i).first()).toBeVisible();
  });

  test("expired authorization renders expired badge with no withdraw button", async ({
    directEntryPage,
  }) => {
    await mockCommonManageDeps(directEntryPage);

    await directEntryPage.route("**/public/v1/reservations/manage?*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          makeManageResponse({
            eligible: false,
            reason: "CUTOFF_PASSED",
            timeUpgrade: {
              status: "expired",
              originalStartTime: ORIGINAL_START,
              originalEndTime: ORIGINAL_END,
              targetStartTime: TARGET_START,
              targetEndTime: TARGET_END,
              targetLocalTime: "18:30",
              ianaTimezone: "America/New_York",
              changedAt: new Date().toISOString(),
            },
          })
        ),
      })
    );

    await directEntryPage.goto(`reservations/manage?token=${MANAGE_TOKEN}`);
    const card = directEntryPage.getByTestId("time-upgrade-card");
    await expect(card.getByTestId("time-upgrade-status-badge")).toHaveText("Expired");
    await expect(card.getByRole("button", { name: /withdraw/i })).toHaveCount(0);
    await expect(card.getByRole("checkbox")).toHaveCount(0);
  });
});
