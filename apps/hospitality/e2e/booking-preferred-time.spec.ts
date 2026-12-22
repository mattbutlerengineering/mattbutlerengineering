import { test, expect } from "./fixtures.js";
import { pickBookingDate } from "./booking-date.js";
import { localDay } from "./local-day.js";

const VENUE_SLUG = "e2e-test-bistro";

test.describe("Booking widget — preferred time and fallback selection (#13119)", () => {
  test("optional preferred time works by keyboard and keeps 4 PM fallback selectable", async ({
    directEntryPage,
  }) => {
    const requestedUrls: URL[] = [];
    const targetDay = localDay(2);
    // e2e-test-bistro operates in America/New_York (EST = UTC-5 in December, EDT = UTC-4 in summer);
    // compute the exact UTC instant for 4:00 PM venue-local on targetDay.
    const noonUtc = new Date(`${targetDay}T12:00:00.000Z`);
    const nyHourAtNoon = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        hour: "2-digit",
        hourCycle: "h23",
      }).format(noonUtc)
    );
    const utcOffsetHours = 12 - nyHourAtNoon;
    const fourPmVenueLocalIso = new Date(
      Date.parse(`${targetDay}T16:00:00.000Z`) + utcOffsetHours * 3_600_000
    ).toISOString();

    await directEntryPage.route("**/public/v1/venues/*/availability*", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/availability")) {
        requestedUrls.push(url);
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: [{ time: fourPmVenueLocalIso, available: true }],
          }),
        });
      }
      return route.fallback();
    });

    await directEntryPage.goto(`book/${VENUE_SLUG}`);
    await pickBookingDate(directEntryPage, targetDay);

    // Preferred time is optional and starts without an acceptable window selector.
    const preferredTimeTrigger = directEntryPage.getByRole("combobox", { name: /preferred time/i });
    await expect(preferredTimeTrigger).toBeVisible();
    await expect(
      directEntryPage.getByRole("combobox", { name: /how close is good/i })
    ).toBeHidden();

    // Open and choose 7:00 PM with keyboard navigation.
    await preferredTimeTrigger.focus();
    await directEntryPage.keyboard.press("Enter");
    const sevenPmOption = directEntryPage.getByRole("option", { name: /7:00\s?PM/i });
    await expect(sevenPmOption).toBeVisible();
    await sevenPmOption.click();

    // Acceptable window appears with default 30 min; confirm keyboard navigation.
    const windowTrigger = directEntryPage.getByRole("combobox", { name: /how close is good/i });
    await expect(windowTrigger).toBeVisible();
    await windowTrigger.focus();
    await directEntryPage.keyboard.press("Enter");
    await directEntryPage.keyboard.press("ArrowDown");
    await directEntryPage.keyboard.press("Enter");

    await directEntryPage.getByRole("button", { name: "Find Available Times" }).click();

    await expect.poll(() => requestedUrls.at(-1)?.searchParams.get("date")).toBe(targetDay);
    expect(requestedUrls.at(-1)?.searchParams.get("time")).toBe("19:00");
    expect(requestedUrls.at(-1)?.searchParams.get("windowMinutes")).toBeTruthy();

    // 4 PM fallback remains visible and selectable even though 7 PM was preferred.
    const fallbackOption = directEntryPage.getByRole("option", { name: /4:00\s?PM/i });
    await expect(fallbackOption).toBeVisible();
    await fallbackOption.focus();
    await directEntryPage.keyboard.press("Enter");
    await expect(directEntryPage.getByLabel(/name/i)).toBeVisible();
  });

  test("leaving preferred time unspecified omits time and windowMinutes", async ({
    directEntryPage,
  }) => {
    const requestedUrls: URL[] = [];
    await directEntryPage.route("**/public/v1/venues/*/availability*", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/availability")) {
        requestedUrls.push(url);
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: [] }),
        });
      }
      return route.fallback();
    });

    await directEntryPage.goto(`book/${VENUE_SLUG}`);
    await directEntryPage.getByRole("button", { name: "Find Available Times" }).click();

    await expect.poll(() => requestedUrls.length).toBeGreaterThan(0);
    const params = requestedUrls.at(-1)!.searchParams;
    expect(params.has("time")).toBe(false);
    expect(params.has("windowMinutes")).toBe(false);
  });

  test("renders localized preferred time and window labels in es-MX", async ({
    directEntryPage,
  }) => {
    await directEntryPage.addInitScript(() => {
      window.localStorage.setItem("mbe-booking-widget-locale", "es-MX");
    });

    await directEntryPage.goto(`book/${VENUE_SLUG}`);
    const preferredTimeTrigger = directEntryPage.getByRole("combobox", {
      name: /hora preferida/i,
    });
    await expect(preferredTimeTrigger).toBeVisible();
    await expect(
      directEntryPage.getByText(/seguiremos mostrando todos los horarios disponibles/i)
    ).toBeVisible();

    await preferredTimeTrigger.focus();
    await directEntryPage.keyboard.press("Enter");
    const sevenPmOption = directEntryPage.getByRole("option", { name: /7:00\s?p\.\s?m\.|19:00/i });
    await expect(sevenPmOption).toBeVisible();
    await sevenPmOption.click();

    await expect(
      directEntryPage.getByRole("combobox", { name: /qué margen te funciona/i })
    ).toBeVisible();
  });
});
