import { test, expect } from "./fixtures.js";
import { weekPanel } from "./helpers/first-paint.js";
import { mockEmptyVenue } from "./helpers/empty-venue-mock.js";
import { setDemoWeek } from "./helpers/quick-setup-scenarios.js";
import { DEMO_WEEK_TODAY, calendarWeek, nextMonday } from "./helpers/week-dates.js";

/**
 * One weekday of a regular week (PRD: Change regular week, one day). The demo week is entered in
 * quick setup; Regular hours then gives Lunch different hours on Wednesday only. The other
 * six weekdays must resolve as before, no schedule or assignment may appear (the save writes only
 * regular versions), and History must name Wednesday.
 *
 * The calendar's days and the History entry come from `mockEmptyVenue`: the days from the same
 * pure engine the service runs, the entry shaped as the service writes a `regular_week_changed`
 * audit row. Local run, synthetic OIDC session (auth.setup.ts skipped; no Auth0 E2E creds locally).
 */
test.describe("Change one weekday of the regular week", () => {
  test("Lunch closes earlier on Wednesday only", async ({ mockedPage: page }) => {
    test.slow();
    await page.clock.setFixedTime(new Date(`${DEMO_WEEK_TODAY}T12:00:00Z`));
    const state = await mockEmptyVenue(page, { derive: true });
    await page.goto("availability/calendar");
    await setDemoWeek(page);
    await page.getByRole("button", { name: "Save and open bookings" }).click();
    // Saved from the calendar route, the card gives way to the calendar (#9944 S6a).
    const monday = nextMonday(DEMO_WEEK_TODAY);
    const openNextWeek = async () => {
      await expect(page.getByRole("grid")).toBeVisible();
      await page.getByRole("radio", { name: "Week" }).click();
      await expect(page.getByRole("radio", { name: "Week" })).toBeChecked();
      await page.getByRole("button", { name: "Next", exact: true }).click();
    };
    await openNextWeek();
    await expect(
      page.getByRole("group", { name: /Christmas Eve isn't planned yet/ })
    ).toBeVisible();
    const before = await calendarWeek(page, monday);
    expect(before.Wednesday).toContain("Lunch 11:30 AM–2:30 PM, last seating 1:45 PM");

    // Regular hours' week form: a block of different hours for Lunch on Wednesday, saved from
    // today without a drawer or a date.
    await page.goto("availability/hours");
    const panel = weekPanel(page);
    // The page opens with the first service's line open: Lunch.
    await expect(panel.getByRole("button", { name: /^Lunch ?, /, expanded: true })).toBeVisible();
    await panel.getByRole("button", { name: "Different hours on some days" }).first().click();
    const block = panel.getByRole("group", { name: "Lunch: different hours" });
    await block.getByText("Wed", { exact: true }).click();
    await block.getByRole("combobox", { name: "Closes" }).click();
    await page
      .getByRole("listbox", { name: "Closes" })
      .getByRole("option", { name: "1:00 PM", exact: true })
      .click();
    await panel.getByRole("button", { name: "Save", exact: true }).click();
    // The save returns to the hub.
    await expect(page).toHaveURL(/\/availability$/);

    // Wednesday's lunch moved; the other six weekdays read as before.
    await page.goto("availability/calendar");
    await openNextWeek();
    const after = await calendarWeek(page, monday);
    expect(after.Wednesday).not.toEqual(before.Wednesday);
    expect(after.Wednesday).toContain("Lunch 11:30 AM–1:00 PM, last seating 12:15 PM");
    for (const day of Object.keys(before).filter((d) => d !== "Wednesday")) {
      expect(after[day], day).toEqual(before[day]);
    }

    // No schedule of its own: the save writes the new regular version and end-dates the superseded
    // one, both kind "regular" and named "Regular week".
    const saved = state.savedBody()?.changes as {
      upsert: { schedules?: Array<{ kind: string; name: string }> };
    };
    expect(saved.upsert.schedules?.map((s) => [s.kind, s.name])).toEqual([
      ["regular", "Regular week"],
      ["regular", "Regular week"],
    ]);

    // History names the weekday. It is a page at its own address (C2.6).
    await page.goto("availability/history");
    await expect(
      page.getByTestId("history-page").getByText(/Changed regular hours from .*: Wed$/)
    ).toBeVisible();
  });
});
