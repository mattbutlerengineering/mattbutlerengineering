import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { setCheckbox } from "./helpers/choose-radio.js";
import { pickBookingDate } from "./booking-date.js";
import { localDay } from "./local-day.js";

const VENUE_SLUG = "e2e-test-bistro";
const FUTURE_DATE = localDay(7);

function makeStatusView(overrides: Record<string, unknown> = {}) {
  return {
    id: "alert-e2e-1",
    date: FUTURE_DATE,
    windowStartMin: 19 * 60,
    windowEndMin: 21 * 60,
    partySize: 2,
    status: "WAITING",
    notifiedAt: null,
    expiresAt: null,
    declinedAt: null,
    createdAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

async function mockFutureNoAvailability(page: Page) {
  await page.route(`**/public/v1/venues/${VENUE_SLUG}/availability*`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [] }),
    })
  );
  await page.route(`**/public/v1/venues/${VENUE_SLUG}/config*`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          slug: VENUE_SLUG,
          name: "E2E Test Bistro",
          ianaTimezone: "UTC",
          currencyCode: "USD",
          settings: { maxAdvanceBooking: 365 },
          deposit: {
            enabled: false,
            depositType: null,
            amountCents: null,
            freeCancellationHours: null,
            lateCancellationFeePercent: null,
            noShowFeePercent: null,
          },
        },
      }),
    })
  );
}

test.describe("SlotAlert future-opening requests & offer management (#13122)", () => {
  test("requires unchecked consent, creates alert with manage link, views status, and cancels cleanly", async ({
    directEntryPage,
  }) => {
    await mockFutureNoAvailability(directEntryPage);

    let currentStatus = makeStatusView();
    const postedBodies: Array<Record<string, unknown>> = [];

    await directEntryPage.route(`**/public/v1/venues/${VENUE_SLUG}/slot-alerts`, (route) => {
      if (route.request().method() === "POST") {
        postedBodies.push(route.request().postDataJSON() as Record<string, unknown>);
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              id: "alert-e2e-1",
              date: FUTURE_DATE,
              windowStartMin: 19 * 60,
              windowEndMin: 21 * 60,
              partySize: 2,
              status: "WAITING",
              createdAt: "2026-12-20T00:00:00.000Z",
              manageToken: "mgr-e2e-token",
            },
          }),
        });
      }
      return route.fallback();
    });

    await directEntryPage.route(`**/public/v1/venues/${VENUE_SLUG}/slot-alerts/status*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: currentStatus }),
      })
    );

    await directEntryPage.route(
      `**/public/v1/venues/${VENUE_SLUG}/slot-alerts/cancel*`,
      (route) => {
        currentStatus = makeStatusView({ status: "CANCELLED" });
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: currentStatus }),
        });
      }
    );

    await directEntryPage.goto(`book/${VENUE_SLUG}`);
    await pickBookingDate(directEntryPage, FUTURE_DATE);
    await directEntryPage.getByRole("button", { name: "Find Available Times" }).click();

    await directEntryPage.getByRole("button", { name: "Notify me if a table opens" }).click();
    await expect(
      directEntryPage.getByRole("heading", { name: "Notify me if a table opens" })
    ).toBeVisible();
    await expect(directEntryPage.getByText(/does not guarantee a table/i)).toBeVisible();

    await directEntryPage.getByLabel(/^name/i).fill("Alex Rivera");
    await directEntryPage.getByLabel(/^email/i).fill("alex@example.com");

    const consentCheckbox = directEntryPage.getByRole("checkbox");
    await expect(consentCheckbox).not.toBeChecked();

    // Submit blocked when consent checkbox is unchecked
    await directEntryPage.getByRole("button", { name: "Notify me if a table opens" }).click();
    await expect(
      directEntryPage.getByText(/please confirm permission to notify you/i)
    ).toBeVisible();
    expect(postedBodies).toHaveLength(0);

    // Check Rialto checkbox via visible label text helper
    await setCheckbox(
      directEntryPage,
      consentCheckbox,
      "Send me a notification if a table opens",
      true
    );
    await directEntryPage.getByRole("button", { name: "Notify me if a table opens" }).click();

    await expect(
      directEntryPage.getByRole("heading", { name: "You're on the alert list" })
    ).toBeVisible();
    expect(postedBodies).toHaveLength(1);
    expect(postedBodies[0]?.notificationConsentAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/
    );

    const manageLink = directEntryPage.getByRole("link", { name: "Manage or cancel request" });
    await expect(manageLink).toBeVisible();
    await manageLink.click();

    await expect(
      directEntryPage.getByRole("heading", { name: "Waiting for an opening" })
    ).toBeVisible();
    await directEntryPage.getByRole("button", { name: "Cancel request" }).click();
    await directEntryPage
      .getByRole("alertdialog")
      .getByRole("button", { name: "Cancel request" })
      .click();
    await expect(directEntryPage.getByRole("heading", { name: "Request cancelled" })).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: "Cancel request" })).toHaveCount(0);

    // Reopening cancelled link shows terminal state cleanly with no retry action
    await directEntryPage.reload();
    await expect(directEntryPage.getByRole("heading", { name: "Request cancelled" })).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: /retry|cancel/i })).toHaveCount(0);
  });

  test("declines an offered slot alert and keeps terminal declined state on reload", async ({
    directEntryPage,
  }) => {
    let currentStatus = makeStatusView({
      status: "NOTIFIED",
      notifiedAt: "2026-12-20T12:00:00.000Z",
      expiresAt: `${FUTURE_DATE}T19:15:00.000Z`,
    });

    await directEntryPage.route(`**/public/v1/venues/${VENUE_SLUG}/slot-alerts/status*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: currentStatus }),
      })
    );
    await directEntryPage.route(
      `**/public/v1/venues/${VENUE_SLUG}/slot-alerts/decline*`,
      (route) => {
        currentStatus = makeStatusView({
          status: "CANCELLED",
          declinedAt: "2026-12-20T12:05:00.000Z",
        });
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: currentStatus }),
        });
      }
    );

    await directEntryPage.goto(
      `slot-alerts/manage?venue=${VENUE_SLUG}&token=mgr-offer&claim=claim-offer`
    );
    await expect(
      directEntryPage.getByRole("heading", { name: "A table is available" })
    ).toBeVisible();
    await directEntryPage.getByRole("button", { name: "Decline offer" }).click();
    await directEntryPage
      .getByRole("alertdialog")
      .getByRole("button", { name: "Decline offer" })
      .click();

    await expect(directEntryPage.getByRole("heading", { name: "Offer declined" })).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: /claim|decline|retry/i })).toHaveCount(
      0
    );

    await directEntryPage.reload();
    await expect(directEntryPage.getByRole("heading", { name: "Offer declined" })).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: /claim|decline|retry/i })).toHaveCount(
      0
    );
  });

  test("handles 409 already-claimed and 410 expired offers clearly with return to search link", async ({
    directEntryPage,
  }) => {
    await directEntryPage.route(`**/public/v1/venues/${VENUE_SLUG}/slot-alerts/status*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: makeStatusView({
            status: "NOTIFIED",
            notifiedAt: "2026-12-20T12:00:00.000Z",
            expiresAt: `${FUTURE_DATE}T19:15:00.000Z`,
          }),
        }),
      })
    );

    // 409 already claimed
    await directEntryPage.route(`**/public/v1/venues/${VENUE_SLUG}/slot-alerts/claim`, (route) =>
      route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          type: "about:blank",
          title: "Already Claimed",
          status: 409,
          detail: "This table has already been claimed.",
        }),
      })
    );

    await directEntryPage.goto(
      `slot-alerts/manage?venue=${VENUE_SLUG}&token=mgr-taken&claim=claim-taken`
    );
    await directEntryPage.getByRole("button", { name: "Claim table" }).click();
    await expect(directEntryPage.getByText(/table already claimed/i)).toBeVisible();
    await expect(directEntryPage.getByRole("link", { name: "Return to search" })).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: "Claim table" })).toHaveCount(0);

    // 410 expired
    await directEntryPage.route(`**/public/v1/venues/${VENUE_SLUG}/slot-alerts/claim`, (route) =>
      route.fulfill({
        status: 410,
        contentType: "application/json",
        body: JSON.stringify({
          type: "about:blank",
          title: "Claim Expired",
          status: 410,
          detail: "This claim link has expired.",
        }),
      })
    );

    await directEntryPage.goto(
      `slot-alerts/manage?venue=${VENUE_SLUG}&token=mgr-exp&claim=claim-exp`
    );
    await directEntryPage.getByRole("button", { name: "Claim table" }).click();
    await expect(directEntryPage.getByText(/offer expired/i).first()).toBeVisible();
    await expect(directEntryPage.getByRole("link", { name: "Return to search" })).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: "Claim table" })).toHaveCount(0);
  });

  test("claims an active offer and hands off to the booking flow with a held table", async ({
    directEntryPage,
  }) => {
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    await directEntryPage.route(`**/public/v1/venues/${VENUE_SLUG}/slot-alerts/status*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: makeStatusView({
            status: "NOTIFIED",
            notifiedAt: new Date().toISOString(),
            expiresAt,
          }),
        }),
      })
    );
    let claimCalls = 0;
    await directEntryPage.route(`**/public/v1/venues/${VENUE_SLUG}/slot-alerts/claim`, (route) => {
      claimCalls += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            alertId: "alert-e2e-1",
            date: FUTURE_DATE,
            partySize: 2,
            expiresAt,
            sessionId: "sess-e2e-claim",
            hold: {
              id: "hold-e2e-claim",
              venueId: "venue-e2e",
              tableId: "table-1",
              date: FUTURE_DATE,
              startTime: `${FUTURE_DATE}T19:00:00.000Z`,
              endTime: `${FUTURE_DATE}T21:00:00.000Z`,
              partySize: 2,
              sessionId: "sess-e2e-claim",
              expiresAt,
              createdAt: new Date().toISOString(),
            },
          },
        }),
      });
    });

    await directEntryPage.goto(
      `slot-alerts/manage?venue=${VENUE_SLUG}&token=mgr-ok&claim=claim-ok`
    );
    await directEntryPage.getByRole("button", { name: "Claim table" }).click();
    await expect(directEntryPage).toHaveURL(new RegExp(`/book/${VENUE_SLUG}$`));
    await expect(directEntryPage.getByText("Table held for you")).toBeVisible();
    expect(claimCalls).toBe(1);
  });

  test("renders manage view cleanly at 375px mobile viewport with zero horizontal overflow", async ({
    directEntryPage,
  }) => {
    await directEntryPage.setViewportSize({ width: 375, height: 812 });
    await directEntryPage.route(`**/public/v1/venues/${VENUE_SLUG}/slot-alerts/status*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: makeStatusView({
            status: "NOTIFIED",
            notifiedAt: "2026-12-20T12:00:00.000Z",
            expiresAt: `${FUTURE_DATE}T19:15:00.000Z`,
          }),
        }),
      })
    );

    await directEntryPage.goto(
      `slot-alerts/manage?venue=${VENUE_SLUG}&token=mgr-mob&claim=claim-mob`
    );
    await expect(
      directEntryPage.getByRole("heading", { name: "A table is available" })
    ).toBeVisible();

    const main = directEntryPage.getByRole("main");
    const { scrollWidth, clientWidth } = await main.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(scrollWidth, "main scrollWidth at 375px").toBeLessThanOrEqual(clientWidth);
  });
});
