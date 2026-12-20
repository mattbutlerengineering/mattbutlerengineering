import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { loadFixture } from "./api-mocks.js";
import { pickBookingDate } from "./booking-date.js";
import { localDay } from "./local-day.js";

async function reserveExperience(page: Page) {
  const date = localDay(3);
  const time = date + "T22:00:00.000Z";
  const end = date + "T23:15:00.000Z";
  const experience = { id: "show", name: "Pre-show dinner", end };
  const venues = JSON.parse(loadFixture("venues-list"));
  venues.data[0].settings = { goldenHourExperiences: [{ ...experience, minPartySize: 2 }] };
  let booked = false;
  await page.route(/\/api\/v1\/venues(\?|$)/, (r) => r.fulfill({ json: venues }));
  await page.route("**/public/v1/venues/*/availability?*", (r) =>
    r.fulfill({ json: { data: [], offers: [{ time, available: true, experience }] } })
  );
  await page.route("**/public/v1/venues/*/holds", (r) => {
    expect(r.request().postDataJSON()).toMatchObject({
      experienceId: "show",
      acceptedDeparture: end,
      startTime: time,
    });
    return r.fulfill({
      json: {
        data: {
          id: "held",
          sessionId: "guest",
          date,
          startTime: time,
          endTime: end,
          partySize: 2,
          expiresAt: new Date(Date.now() + 600000).toISOString(),
        },
      },
    });
  });
  await page.route("**/public/v1/venues/*/holds/*/confirm", (r) => {
    booked = true;
    return r.fulfill({
      json: {
        data: {
          ...JSON.parse(loadFixture("reservations-list")).data[0],
          date,
          startTime: time,
          endTime: end,
          status: "CONFIRMED",
        },
        depositRequired: false,
      },
    });
  });
  await page.route("**/availability/*/golden-hour?*", (r) =>
    r.fulfill({
      json: {
        data: {
          commitments: booked
            ? [{ id: "booked", table: "Window", name: experience.name, end, seated: true }]
            : [],
          openings: [],
          history: [],
        },
      },
    })
  );
  await page.goto("book/e2e-test-bistro");
  await pickBookingDate(page, date);
  await page.getByRole("button", { name: "Find Available Times" }).click();
  const by = page.getByLabel(/I need to leave by/);
  await by.fill("01:00");
  await expect(page.getByText("No experiences finish by then.")).toBeVisible();
  await by.fill("23:59");
  await page.getByRole("button", { name: /I agree to leave by/ }).click();
  await page.getByLabel("Name").fill("Show Guest");
  await page.getByLabel("Email").fill("show@example.com");
  await page.getByRole("button", { name: "Complete Reservation" }).click();
  await expect(page.getByRole("heading", { name: "Reservation Confirmed!" })).toBeVisible();
}
test("a guest filters by departure and accepts a shorter stay", async ({ directEntryPage }) => {
  await reserveExperience(directEntryPage);
  await expect(directEntryPage.getByText(/Pre-show dinner · Leave by/)).toBeVisible();
});
test("a pre-show departure accepted by the guest reaches the host", async ({
  directEntryPage: page,
}) => {
  await reserveExperience(page);
  await page.route("**/api/v1/venues/*/table-statuses", (route) =>
    route.fulfill({ json: { data: [{ tableId: "tbl_e2e_001", status: "OCCUPIED" }] } })
  );
  await page.goto("host");
  await expect(page.getByText("Window · Pre-show dinner")).toBeVisible();
});
