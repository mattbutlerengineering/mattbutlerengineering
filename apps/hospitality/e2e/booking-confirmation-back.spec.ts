import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { pickBookingDate } from "./booking-date.js";
import { localDay } from "./local-day.js";
import { cancelledMessage } from "./manage-reservation-messages.js";

// Back from manage must not restore the confirmation frozen at booking time.
// The confirmation step does not change the URL, and Cancel Reservation leaves
// with a full navigation, so the browser can restore that document from the
// back-forward cache. Chromium under Playwright often skips that cache; a full
// reload (a fresh booking) is also correct. What is never correct is the old
// CONFIRMED screen. The cache path is pinned in useBookingFlow.test.ts.

const VENUE_SLUG = "e2e-test-bistro";
const VENUE_NAME = "E2E Test Bistro";
const MANAGE_TOKEN = "e2e-confirmation-back-token";
const ORIGINAL_START = "2026-05-17T18:00:00.000Z";
const UPDATED_START = "2026-05-17T19:30:00.000Z";

interface ReservationStore {
  status: "CONFIRMED" | "CANCELLED";
  startTime: string;
}

function jsonBody(data: unknown): string {
  return JSON.stringify({ data });
}

/** A start three days out, so the manage page is not in its night-of layout. */
function bookingTimes(startTime: string) {
  const date = localDay(3);
  const start = new Date(`${date}T${startTime.slice(11)}`);
  return {
    date,
    startTime: start.toISOString(),
    endTime: new Date(start.getTime() + 90 * 60_000).toISOString(),
  };
}

async function mockBooking(page: Page, store: ReservationStore): Promise<void> {
  const { date, startTime, endTime } = bookingTimes(ORIGINAL_START);
  await page.route("**/public/v1/venues/*/table-map*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: jsonBody({ enabled: false, tables: [] }),
    })
  );
  await page.route("**/public/v1/venues/*/guests/recognize*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: jsonBody({ recognized: false, firstName: null, visitCount: 0, hasPreferences: false }),
    })
  );
  await page.route("**/public/v1/venues/*/holds", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: jsonBody({
        id: "hold_e2e_back_001",
        venueId: "ven_e2e_001",
        tableId: "tbl_e2e_001",
        date,
        startTime,
        endTime,
        partySize: 2,
        sessionId: "sess_e2e_back_001",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        createdAt: new Date().toISOString(),
      }),
    })
  );
  await page.route("**/public/v1/venues/*/holds/*/confirm", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          id: "res_e2e_back_001",
          date,
          startTime,
          endTime,
          partySize: 2,
          status: "CONFIRMED",
          notes: null,
          guestName: "Back E2E Guest",
          guestEmail: "back-e2e@example.com",
          guestPhone: null,
          cancellationReason: null,
          cancellationNote: null,
          guestId: null,
          userId: null,
          occasion: null,
          seatingPreference: null,
          tableId: "tbl_e2e_001",
          venueId: "ven_e2e_001",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        manageToken: MANAGE_TOKEN,
        depositRequired: false,
      }),
    })
  );
  await page.route("**/public/v1/reservations/manage/invite", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: jsonBody({ invited: false, confirmed: 0, declined: 0, partySize: 2 }),
    })
  );
  await page.route(/\/public\/v1\/reservations\/manage(\?.*)?$/, (route) => {
    if (route.request().method() === "DELETE") {
      store.status = "CANCELLED";
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: jsonBody({ status: "CANCELLED" }),
      });
    }
    const current = bookingTimes(store.startTime);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: jsonBody({
        reservation: {
          id: "res_e2e_back_001",
          date: current.date,
          startTime: current.startTime,
          endTime: current.endTime,
          partySize: 2,
          guestName: "Back E2E Guest",
          guestEmail: "back-e2e@example.com",
          status: store.status,
          notes: null,
        },
        venue: {
          id: "ven_e2e_001",
          name: VENUE_NAME,
          slug: VENUE_SLUG,
          ianaTimezone: "America/New_York",
        },
      }),
    });
  });
}

async function book(page: Page): Promise<void> {
  await page.goto(`book/${VENUE_SLUG}`);
  await expect(page.getByRole("heading", { name: VENUE_NAME })).toBeVisible();
  await pickBookingDate(page, localDay(3));
  await page.getByRole("button", { name: "Find Available Times" }).click();
  await page.getByRole("option").first().click();
  await page.getByLabel("Name").fill("Back E2E Guest");
  await page.getByLabel("Email").fill("back-e2e@example.com");
  await page.getByRole("button", { name: "Complete Reservation" }).click();
  await expect(page.getByRole("heading", { name: "Reservation Confirmed!" })).toBeVisible();
}

/** The screen Back is allowed to show: the live reservation, or a new booking. */
async function expectNotStaleConfirmation(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/book\//);
  await expect(page.getByRole("heading", { name: "Reservation Confirmed!" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel Reservation" })).toHaveCount(0);
  await expect(
    cancelledMessage(page)
      .or(page.getByRole("button", { name: "Find Available Times" }))
      .or(page.getByText("Checking your reservation…"))
  ).toBeVisible();
  await expect(
    cancelledMessage(page).or(page.getByRole("button", { name: "Find Available Times" }))
  ).toBeVisible();
}

test.describe("Back after managing a reservation", () => {
  test("does not restore a stale CONFIRMED screen after the guest cancels", async ({
    directEntryPage,
  }) => {
    const store: ReservationStore = { status: "CONFIRMED", startTime: ORIGINAL_START };
    await mockBooking(directEntryPage, store);
    await book(directEntryPage);

    await directEntryPage.getByRole("button", { name: "Cancel Reservation" }).click();
    await expect(directEntryPage).toHaveURL(/reservations\/manage/);
    await directEntryPage.getByRole("button", { name: "Cancel Reservation" }).click();
    const dialog = directEntryPage.getByRole("dialog");
    await dialog.getByRole("button", { name: "Cancel Reservation" }).click();
    await expect(cancelledMessage(directEntryPage)).toBeVisible();

    await directEntryPage.goBack();
    await expectNotStaleConfirmation(directEntryPage);

    await directEntryPage.goForward();
    await expect(directEntryPage).toHaveURL(/reservations\/manage/);
    await expect(cancelledMessage(directEntryPage)).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: "Cancel Reservation" })).toHaveCount(
      0
    );
  });

  test("does not restore the original time after the reservation was moved", async ({
    directEntryPage,
  }) => {
    const store: ReservationStore = { status: "CONFIRMED", startTime: UPDATED_START };
    await mockBooking(directEntryPage, store);
    await book(directEntryPage);

    const originalTime = await directEntryPage.evaluate((iso) => {
      return new Date(iso).toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/New_York",
      });
    }, bookingTimes(ORIGINAL_START).startTime);
    const updatedTime = await directEntryPage.evaluate((iso) => {
      return new Date(iso).toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/New_York",
      });
    }, bookingTimes(UPDATED_START).startTime);
    await expect(directEntryPage.getByText(originalTime, { exact: true })).toBeVisible();

    await directEntryPage.getByRole("button", { name: "Cancel Reservation" }).click();
    await expect(directEntryPage).toHaveURL(/reservations\/manage/);
    await expect(directEntryPage.getByText(updatedTime)).toBeVisible();

    await directEntryPage.goBack();
    await expect(directEntryPage).toHaveURL(/\/book\//);
    const confirmed = directEntryPage.getByRole("heading", { name: "Reservation Confirmed!" });
    if ((await confirmed.count()) > 0) {
      await expect(directEntryPage.getByText(updatedTime, { exact: true })).toBeVisible();
      await expect(directEntryPage.getByText(originalTime, { exact: true })).toHaveCount(0);
    } else {
      await expect(
        directEntryPage.getByRole("button", { name: "Find Available Times" })
      ).toBeVisible();
    }

    await directEntryPage.goForward();
    await expect(directEntryPage).toHaveURL(/reservations\/manage/);
    await expect(directEntryPage.getByText(updatedTime)).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: "Change booking" })).toBeVisible();
  });
});
