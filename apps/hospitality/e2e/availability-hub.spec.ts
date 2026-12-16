import type { Locator, Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "./fixtures.js";
import { buildAvailabilityConfigFixture, buildVenueTeamFixture, loadFixture } from "./api-mocks.js";
import type { AvailabilityConfig } from "@mbe/types";
import { mockClosures } from "./helpers/close-mock.js";
import { countFirstPaintControls } from "./helpers/first-paint.js";
import { mockDemoVenue, nextChristmasEve } from "./helpers/demo-venue.js";
import { countInteractions } from "./helpers/interaction-counter.js";
import { createSharedConfig, serveSharedConfig } from "./helpers/shared-config-mock.js";
import { localDay } from "./local-day.js";
import { dayOfNextMonth, pinMidMonth } from "./mid-month-clock.js";

/**
 * The Availability hub (docs/features/availability-hub, breakdown H1.6): the landing page of
 * Availability. It lists what is set up in five rows, in the order they win, and says which rule
 * decides a date. The demo venue is `mockApi`'s (Lunch and Dinner every day) with one special date
 * on the next Dec 24, as in the ux.md hub sketch.
 */

/** The date check's calendar button, which `first-paint.ts` counts and ux.md's budget does not. */
const DATE_FIELD_BUTTON = 1;
/**
 * ux.md's 10 controls plus one per service (two in the demo venue), plus the one above: 13. The
 * header's "Availability map" link went with the map (#10032).
 */
const HUB_FIRST_PAINT_BUDGET = DATE_FIELD_BUTTON + 10 + 2;

const DESKTOP = { width: 1280, height: 800 };
const TABLET = { width: 820, height: 1180 };
const PHONE = { width: 375, height: 812 };

const ROWS = [
  "Regular hours",
  "Seasonal hours",
  "Special dates and holidays",
  "Closures and pauses",
  "Booking rules",
];

const venues = JSON.parse(loadFixture("venues-list")) as { data: Array<{ id: string }> };
const base = `**/api/v1/venues/${String(venues.data[0]?.id)}`;

const DEC_24 = nextChristmasEve();
/** "Thu, Dec 24": the date as the sentence opens with it. */
const DEC_24_TEXT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
}).format(new Date(`${DEC_24}T00:00:00Z`));
const DEC_24_TYPED = `12/24/${DEC_24.slice(0, 4)}`;

async function viewAsHost(page: Page): Promise<void> {
  await page.route(/\/api\/v1\/venues\/[^/?]+\/team$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: { ...buildVenueTeamFixture(), viewerRole: "host" } }),
    })
  );
}

const row = (page: Page, n: number) => page.getByTestId(`hub-row-${n}`);
const rowsHeading = (page: Page) => page.getByRole("heading", { level: 2, name: "Your rules" });

/** Opens the hub and waits until the role has settled and the rows have painted. */
async function openHub(page: Page, viewport = DESKTOP): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto("availability");
  await expect(rowsHeading(page)).toBeVisible();
}

/** True when focus sits on a descendant of `region` (what `region.locator(":focus")` counted). */
const focusInside = (region: Locator): Promise<boolean> =>
  region.evaluate((el) => el !== document.activeElement && el.contains(document.activeElement));

/**
 * How many viewports tall the hub is: the bottom of its last control over the viewport height.
 * The bottom is rounded to a whole CSS pixel, as the browser's own scroll extent is: the row chips
 * sit on the heading baseline, so the layout height carries fractions (800.16 px at 1280x800), and
 * a sub-pixel overhang never scrolls the page or hides the control (#10773).
 */
async function screensTall(page: Page, viewport: { height: number }): Promise<number> {
  const main = page.getByRole("main");
  const scrolled = await main.evaluate((el) => el.scrollTop);
  const box = await page.getByTestId("hub-history").boundingBox();
  if (!box) throw new Error("the hub's History link has no box");
  return Math.round(box.y + box.height + scrolled) / viewport.height;
}

test.describe("Availability hub", () => {
  test.beforeEach(async ({ mockedPage }) => {
    await mockDemoVenue(mockedPage);
  });

  test("a Manager reads the five rows in order, checks Dec 24, and every action leads to a view that renders", async ({
    mockedPage: page,
  }) => {
    await openHub(page);
    await expect(page).toHaveURL(/\/availability$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Availability");
    await expect(page.getByText("Later rules win on the dates they cover.")).toBeVisible();
    const rules = page.getByRole("list", { name: "Your rules" });
    await expect(rules.getByRole("heading", { level: 3 })).toHaveText(ROWS);

    // First paint: 10 controls plus one per service (two here) by ux.md, which counts the date
    // field once; `first-paint.ts` also counts its calendar button (not a tab stop), so +1. C2.4's
    // "Close or pause" is one of ux.md's 10. The extra control is the always-shown "Availability
    // map" link, required by #8864 AC4 (the hub links to the map); the Owner raised the budget
    // from 13 to 14 for it (2026-11-15).
    const { count, controls } = await countFirstPaintControls(page, null);
    test.info().annotations.push({
      type: "hub first paint controls (agent stand-in)",
      description: `${count}: ${controls.join(" | ")}`,
    });
    expect(count, controls.join("\n")).toBeLessThanOrEqual(HUB_FIRST_PAINT_BUDGET);
    expect(await screensTall(page, DESKTOP)).toBeLessThanOrEqual(1.0);

    // The date check: one typed date, one sentence, and the row that decided it is marked in text.
    await expect(page.getByText(/^decides /)).toHaveCount(0);
    const field = page.getByRole("combobox", { name: "Check a date" });
    await field.fill(DEC_24_TYPED);
    await field.press("Enter");
    await expect(page.getByTestId("hub-date-answer")).toContainText(
      `${DEC_24_TEXT}: Dinner 4:00 PM–8:00 PM. Decided by your special date, which wins over your regular hours.`
    );
    await expect(row(page, 3).getByText("decides Dec 24")).toBeVisible();
    await expect(page.getByText(/^decides /)).toHaveCount(1);

    // Each service's line and each row's action is a link built by the address module.
    const closures = /\/availability\/closures$/;
    const edit = (n: number, name: string) => row(page, n).getByRole("link", { name });
    await expect(row(page, 1).getByRole("link", { name: /^Lunch / })).toHaveAttribute(
      "href",
      /\/availability\/hours\?service=vs-lunch$/
    );
    await expect(row(page, 1).getByRole("link", { name: /^Dinner / })).toHaveAttribute(
      "href",
      /\/availability\/hours\?service=vs-dinner$/
    );
    await expect(edit(4, "View Closures and pauses")).toHaveAttribute("href", closures);
    await expect(edit(5, "Edit Booking rules")).toHaveAttribute(
      "href",
      /\/availability\/booking-rules$/
    );

    // PRD 17: every address a row leads to renders a view. The other links share these addresses.
    const back = async () => {
      await page.goBack();
      await expect(rowsHeading(page)).toBeVisible();
    };
    await edit(1, "Edit Regular hours").click();
    await expect(page.getByRole("heading", { level: 1, name: "Regular hours" })).toBeVisible();
    await back();
    await edit(2, "Add Seasonal hours").click();
    await expect(page).toHaveURL(/\/availability\/seasonal\/new$/);
    await expect(page.getByRole("textbox", { name: /Seasonal hours name/ })).toBeVisible();
    await back();
    await edit(3, "Edit Special dates and holidays").click();
    // Special dates and holidays is a page of its own (#9944 S2c), no longer a layer of the calendar.
    await expect(page).toHaveURL(/\/availability\/special-dates$/);
    await expect(page.getByRole("heading", { level: 1, name: "Special dates" })).toBeVisible();
    await back();
    // Closures and pauses is a page of its own (L3.2).
    await edit(4, "View Closures and pauses").click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Closures and pauses" })
    ).toBeVisible();
    await back();
    await page.getByRole("link", { name: "Open calendar" }).click();
    await expect(page).toHaveURL(/\/availability\/calendar(\?|$)/);
    await expect(page.getByRole("grid")).toBeVisible();
    await back();
    // History is a page at its own address (C2.6); Back closes it.
    await page.route(`${base}/availability/changes*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { total: 0, offset: 0, items: [] } }),
      })
    );
    await page.getByTestId("hub-history").click();
    await expect(page).toHaveURL(/\/availability\/history$/);
    // A page, not a drawer over the hub (#10277): its own level-1 heading, and no dialog.
    await expect(page.getByTestId("history-page")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "History" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "History" })).toHaveCount(0);
    await back();
    await expect(page.getByTestId("history-page")).toHaveCount(0);
    // The hub mounts afresh, so focus lands on its heading, as from every other hub page (#10292).
    await expect(page.getByRole("heading", { level: 1, name: "Availability" })).toBeFocused();
  });

  test("a Host reads the same rows and sees no edit control", async ({ mockedPage: page }) => {
    await viewAsHost(page);
    await openHub(page);
    await expect(
      page.getByRole("list", { name: "Your rules" }).getByRole("heading", { level: 3 })
    ).toHaveText(ROWS);
    await expect(page.getByRole("main").getByRole("link", { name: /^(Edit|Add) / })).toHaveCount(0);
    await expect(
      page.getByRole("main").getByRole("button", { name: /Edit|Add|Close|Pause/ })
    ).toHaveCount(0);
    for (const n of [1, 2, 5]) await expect(row(page, n).getByRole("link")).toHaveCount(0);
    await expect(
      row(page, 3).getByRole("link", { name: "View Special dates and holidays" })
    ).toBeVisible();
    await expect(
      row(page, 4).getByRole("link", { name: "View Closures and pauses" })
    ).toBeVisible();
    // Reading is not editing: a Host still checks a date.
    const field = page.getByRole("combobox", { name: "Check a date" });
    await field.fill(DEC_24_TYPED);
    await field.press("Enter");
    await expect(row(page, 3).getByText("decides Dec 24")).toBeVisible();
  });

  for (const [name, viewport] of [
    ["desktop", DESKTOP],
    ["tablet", TABLET],
    ["phone", PHONE],
  ] as const) {
    test(`has no axe violation and no sideways scroll on a ${name} (${viewport.width}px)`, async ({
      mockedPage: page,
    }) => {
      await openHub(page, viewport);
      // With an answer on screen, so the sentence and the marker are checked too.
      const field = page.getByRole("combobox", { name: "Check a date" });
      await field.fill(DEC_24_TYPED);
      await field.press("Enter");
      await expect(row(page, 3).getByText("decides Dec 24")).toBeVisible();

      const results = await new AxeBuilder({ page }).include("main").analyze();
      expect(results.violations).toEqual([]);
      const overflow = await page
        .getByRole("main")
        .evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  // #10038 / #10027: the active sidebar item's gold label was 2.94:1 in light mode. The sidebar sits
  // outside <main>, which the axe checks above are scoped to, so it is checked on its own here.
  for (const theme of ["light", "dark"] as const) {
    test(`the sidebar has no color-contrast violation in ${theme} mode`, async ({
      mockedPage: page,
    }) => {
      // Stored before load: a stored preference wins over the server one (useThemeServerHydration),
      // so the page paints in `theme` from the start and never switches mid-check.
      await page.addInitScript((t) => localStorage.setItem("mbe-theme-preference", t), theme);
      await openHub(page, DESKTOP);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.getAttribute("data-theme")))
        .toBe(theme);
      const nav = page.getByRole("navigation", { name: "Dashboard navigation" });
      // The active item is what failed; without it on screen the check would pass vacuously.
      // The Availability host carries aria-current="true" and its rail item "page".
      await expect
        .poll(() =>
          nav.evaluate((el) => {
            const active = el.querySelector("[aria-current]");
            if (!active) return false;
            const box = active.getBoundingClientRect();
            return (
              box.width > 0 && box.height > 0 && getComputedStyle(active).visibility !== "hidden"
            );
          })
        )
        .toBe(true);

      const results = await new AxeBuilder({ page })
        .include('nav[aria-label="Dashboard navigation"]')
        .withRules(["color-contrast"])
        .analyze();
      expect(results.violations).toEqual([]);
      expect(results.incomplete.flatMap((r) => r.nodes.map((n) => n.target))).toEqual([]);
    });
  }

  test("on a 375x812 phone the first paint stays within the budget and a screen and a half", async ({
    mockedPage: page,
  }) => {
    await openHub(page, PHONE);
    const { count, controls } = await countFirstPaintControls(page, null);
    expect(count, controls.join("\n")).toBeLessThanOrEqual(HUB_FIRST_PAINT_BUDGET);
    expect(await screensTall(page, PHONE)).toBeLessThanOrEqual(1.5);
  });
});

/** Booking rules (breakdown C2.5): a page at its own address. */
test.describe("Availability hub: Booking rules", () => {
  const drawer = (page: Page) => page.getByTestId("booking-rules-page");
  const daysAhead = (page: Page) => drawer(page).getByLabel("How far ahead guests can book (days)");

  async function capturePatches(page: Page): Promise<Array<Record<string, unknown>>> {
    const patches: Array<Record<string, unknown>> = [];
    await page.route(/\/api\/v1\/venues\/[^/?]+$/, (route) => {
      if (route.request().method() === "PATCH") patches.push(route.request().postDataJSON());
      return route.fallback();
    });
    return patches;
  }

  test("changing how far ahead guests book is 3 steps from the hub, and the save offers Undo", async ({
    mockedPage: page,
  }) => {
    await mockDemoVenue(page);
    const patches = await capturePatches(page);
    await openHub(page);
    const counter = countInteractions(page);

    await counter.page.getByRole("link", { name: "Edit Booking rules" }).click();
    await expect(page).toHaveURL(/\/availability\/booking-rules$/);
    // PRD 18: focus is inside the drawer once it has opened.
    await expect.poll(() => focusInside(drawer(page))).toBe(true);
    await expect(drawer(page).getByText("Changes here are not listed in History.")).toBeVisible();
    await daysAhead(counter.page).fill("60");
    await drawer(counter.page).getByRole("button", { name: "Save", exact: true }).click();

    await expect.poll(() => patches.length).toBe(1);
    expect(patches[0]).toMatchObject({ settings: { maxAdvanceBooking: 60 } });
    // PRD 7: target 3 (walkthrough 14). Baseline 4.
    expect(counter.count()).toBe(3);
    await expect(page).toHaveURL(/\/availability$/);
    await expect(drawer(page)).toHaveCount(0);
    const notifications = page.getByRole("region", { name: "Notifications" });
    await expect(notifications.getByText("Booking rules saved")).toBeVisible();
    await expect(notifications.getByRole("button", { name: "Undo" })).toBeVisible();
  });

  test("leaving the drawer with an unsaved change asks first", async ({ mockedPage: page }) => {
    await mockDemoVenue(page);
    const patches = await capturePatches(page);
    await openHub(page);
    await page.getByRole("link", { name: "Edit Booking rules" }).click();
    await daysAhead(page).fill("60");

    const prompt = page.getByRole("alertdialog", { name: "Discard your changes?" });
    await drawer(page).getByRole("button", { name: "Cancel" }).click();
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Keep editing" }).click();
    await expect(prompt).toHaveCount(0);
    await expect(page).toHaveURL(/\/availability\/booking-rules$/);
    await expect(daysAhead(page)).toHaveValue("60");

    // Browser Back asks too, and Discard returns to the hub with nothing saved.
    await page.goBack();
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Discard" }).click();
    await expect(page).toHaveURL(/\/availability$/);
    await expect(drawer(page)).toHaveCount(0);
    await expect(rowsHeading(page)).toBeVisible();
    expect(patches).toEqual([]);
  });
});

/** Regular hours (breakdown E4.4): a page of its own, opened from hub row 1. */
test.describe("Availability hub: Regular hours", () => {
  const saveBar = (page: Page) => page.getByTestId("editor-save-bar");
  const saveButton = (page: Page) => saveBar(page).getByRole("button", { name: /^Save/ });

  /** The demo venue's week, held in memory so a save is read back; Undo's revert is counted. */
  async function serveWeek(page: Page) {
    const store = createSharedConfig(buildAvailabilityConfigFixture().config as AvailabilityConfig);
    await serveSharedConfig(page, store);
    const reverts: string[] = [];
    await page.route(`${base}/availability/changes/*/revert`, (route) => {
      reverts.push(route.request().url());
      store.version += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { version: store.version, changeId: "change-undo" } }),
      });
    });
    return { store, reverts };
  }

  /** How many viewports tall the page's content is (the main area is the scroll container). */
  const pageScreens = (page: Page) =>
    page.evaluate(() => {
      const main = document.querySelector("main#main-content");
      if (!main) throw new Error("no <main id=main-content> on the page");
      const bottom = Math.max(
        document.documentElement.scrollHeight,
        main.scrollHeight + main.getBoundingClientRect().top
      );
      return bottom / window.innerHeight;
    });

  test("walkthrough 10: Dinner's close in 4 steps, with Save 6 Tabs away, and back to row 1 with Undo", async ({
    mockedPage: page,
  }) => {
    const { store, reverts } = await serveWeek(page);
    await openHub(page);
    const counter = countInteractions(page);

    await counter.page
      .getByTestId("hub-row-1")
      .getByRole("link", { name: /^Dinner / })
      .click();
    await expect(page).toHaveURL(/\/availability\/hours\?service=vs-dinner$/);
    await expect(page.getByRole("heading", { level: 1, name: "Regular hours" })).toBeVisible();
    const closes = page.getByRole("combobox", { name: "Closes" });
    await expect(closes).toHaveCount(1);
    await counter.page.getByRole("combobox", { name: "Closes" }).click();
    await counter.page
      .getByRole("listbox", { name: "Closes" })
      .getByRole("option", { name: "11:30 PM", exact: true })
      .click();
    await expect(saveButton(page)).toBeEnabled();

    // PRD 7: the form after one edit, at most 30 controls within 1.5 screens.
    const { count, controls } = await countFirstPaintControls(page, null);
    test.info().annotations.push({
      type: "regular hours controls after one edit",
      description: `${count}: ${controls.join(" | ")}`,
    });
    expect(count, controls.join("\n")).toBeLessThanOrEqual(30);
    expect(await pageScreens(page)).toBeLessThanOrEqual(1.5);

    // PRD 8 / ux.md: the save bar is the next Tab stop after the open service.
    await closes.focus();
    let presses = 0;
    const onSave = () =>
      page.evaluate(() => {
        const active = document.activeElement;
        return (
          !!active?.closest('[data-testid="editor-save-bar"]') &&
          /^Save/.test(active.textContent?.trim() ?? "")
        );
      });
    while (!(await onSave()) && presses < 20) {
      await page.keyboard.press("Tab");
      presses += 1;
    }
    expect(presses).toBeLessThanOrEqual(6);

    await counter.page.getByTestId("editor-save-bar").getByRole("button", { name: "Save" }).click();
    await expect.poll(() => store.configPuts.length).toBe(1);
    // Walkthrough 10: target 4 (baseline 3).
    expect(counter.count()).toBeLessThanOrEqual(4);

    await expect(page).toHaveURL(/\/availability$/);
    await expect.poll(() => focusInside(page.getByTestId("hub-row-1"))).toBe(true);
    await expect(page.getByTestId("hub-row-1")).toContainText("11:30 PM");
    const notifications = page.getByRole("region", { name: "Notifications" });
    await notifications.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => reverts.length).toBe(1);
  });

  test("walkthroughs 5 and 1 in 7 steps each, and leaving with a draft asks first", async ({
    mockedPage: page,
  }) => {
    const { store } = await serveWeek(page);
    await openHub(page);

    // Walkthrough 5: Dinner seats every 30 minutes and takes phone bookings only.
    const five = countInteractions(page);
    await five.page
      .getByTestId("hub-row-1")
      .getByRole("link", { name: /^Dinner / })
      .click();
    await five.page.getByRole("button", { name: "More options" }).click();
    await five.page.getByRole("combobox", { name: "Seat every" }).click();
    await five.page.getByRole("option", { name: "30 min", exact: true }).click();
    await five.page.getByRole("combobox", { name: "Booked by" }).click();
    await five.page.getByRole("option", { name: "Phone only", exact: true }).click();
    await five.page.getByTestId("editor-save-bar").getByRole("button", { name: "Save" }).click();
    await expect.poll(() => store.configPuts.length).toBe(1);
    expect(five.count()).toBeLessThanOrEqual(7);
    const dinnerRows = (store.configPuts[0]?.changes.upsert.scheduleServices ?? []).filter(
      (row) => row.venueServiceId === "vs-dinner"
    );
    expect(dinnerRows.length).toBeGreaterThan(0);
    for (const row of dinnerRows) {
      expect(row.seating).toEqual({ version: 1, interval: 30 });
      expect(row.bookingTypes).toEqual(["phone"]);
    }
    await expect(page).toHaveURL(/\/availability$/);

    // Walkthrough 1: weekend Brunch beside every-day Lunch, the overlap fixed in one press.
    const one = countInteractions(page);
    await one.page.getByRole("link", { name: "Edit Regular hours" }).click();
    await one.page.getByRole("button", { name: "Add another service" }).click();
    await one.page.getByRole("button", { name: "Brunch", exact: true }).click();
    // Lunch is open too: its overlap with Brunch holds it open. Brunch's row is the last.
    await one.page.getByRole("button", { name: "Different days for this service" }).last().click();
    await one.page.getByRole("button", { name: "Weekends", exact: true }).first().click();
    await one.page.getByRole("button", { name: "Run Lunch on weekdays only" }).click();
    await one.page.getByTestId("editor-save-bar").getByRole("button", { name: "Save" }).click();
    await expect.poll(() => store.configPuts.length).toBe(2);
    expect(one.count()).toBeLessThanOrEqual(7);
    expect(store.config.venueServices.map((s) => s.name)).toContain("Brunch");
    await expect(page).toHaveURL(/\/availability$/);

    // PRD 11: leaving with a draft asks first, and Keep editing keeps it.
    await page.getByRole("link", { name: "Edit Regular hours" }).click();
    await page.getByRole("button", { name: "Add another service" }).click();
    // The way back is the breadcrumb (#10781), not a header link.
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    await crumbs.getByRole("button", { name: "Availability" }).click();
    const prompt = page.getByRole("alertdialog", { name: "Discard your changes?" });
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Keep editing" }).click();
    await expect(page).toHaveURL(/\/availability\/hours$/);
    expect(store.configPuts).toHaveLength(2);
  });
});

/**
 * Close and Pause from the address (breakdown C2.4): the layout hosts both dialogs from `?close=`
 * and `?pause=1`, over the hub or any other view. The closure endpoints are `mockClosures`'s, so
 * a saved closure comes back in the config and row 4 reads it without a reload.
 */
test.describe("Availability hub: Close and Pause", () => {
  const menu = (page: Page) => page.getByRole("button", { name: "Close or pause" });
  const closeDialog = (page: Page) => page.getByRole("dialog", { name: /^Close / });
  const dateField = (page: Page) => page.getByRole("combobox", { name: "Date", exact: true });
  const endField = (page: Page) => page.getByRole("combobox", { name: "End date (optional)" });

  /** A day of next month: one "Next" away on the calendar, clear of any zone's day boundary. */
  const nextMonth = dayOfNextMonth;

  async function mockBarSection(page: Page): Promise<void> {
    await page.route(/\/api\/v1\/floor-plan-sections(\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [
            {
              id: "sec-bar",
              venueId: "ven_e2e_001",
              floorPlanId: "fp_e2e_001",
              name: "Bar",
              color: "#8b7355",
              displayOrder: 0,
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
            },
          ],
        }),
      })
    );
  }

  test("pausing online booking tonight is 3 steps from the hub, and row 4 reads it at once", async ({
    mockedPage: page,
  }) => {
    const closures = await mockClosures(page);
    await openHub(page);
    const counter = countInteractions(page);

    await menu(counter.page).click();
    await counter.page.getByRole("menuitem", { name: "Pause online booking" }).click();
    const dialog = page.getByRole("dialog", { name: "Pause online booking" });
    await expect(page).toHaveURL(/\/availability\?pause=1$/);
    // PRD 18: focus is inside the dialog, on Tonight, which is already chosen.
    await expect(dialog.getByRole("radio", { name: "Tonight" })).toBeFocused();
    await counter.page.getByRole("button", { name: "Pause until tonight ends" }).click();

    await expect.poll(() => closures.saved()).not.toBeNull();
    // PRD 7: target 3 (walkthrough 13).
    expect(counter.count()).toBe(3);
    expect(closures.saved()).toMatchObject({
      rule: { kind: "closure", targetKind: "booking", bookingTypes: ["online"] },
    });
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/availability$/);
    await expect(menu(page)).toBeFocused();
    await expect(row(page, 4)).toContainText("Online booking paused until tonight ends");
    const notifications = page.getByRole("region", { name: "Notifications" });
    await expect(notifications.getByRole("button", { name: "Undo" })).toBeVisible();
  });

  test("closing one date is at most 5 steps, and a week is counted, both typed from the hub", async ({
    mockedPage: page,
  }) => {
    const closures = await mockClosures(page);
    const posted: Array<{ rule: { startsOn: string; endsOn: string | null } }> = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/closures$/.test(request.url())) {
        posted.push(request.postDataJSON());
      }
    });
    await pinMidMonth(page);
    await openHub(page);

    const one = countInteractions(page);
    await menu(one.page).click();
    await one.page.getByRole("menuitem", { name: "Close the venue or part of it" }).click();
    await expect(page).toHaveURL(/\/availability\?close=venue$/);
    // PRD 18: focus opens on the date, inside the dialog.
    await expect(
      closeDialog(page).getByRole("combobox", { name: "Date", exact: true })
    ).toBeFocused();
    const day = nextMonth(15);
    await dateField(one.page).fill(day);
    await dateField(one.page).press("Enter");
    await one.page.getByTestId("close-primary").click();
    await expect.poll(() => closures.saved()).not.toBeNull();
    // PRD 7: target at most 5 (walkthrough 11): the typed date is a fill and an Enter.
    expect(one.count()).toBeLessThanOrEqual(5);
    expect(closures.saved()).toMatchObject({ rule: { startsOn: day, endsOn: day } });
    await expect(closeDialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/availability$/);
    await expect(menu(page)).toBeFocused();

    const week = countInteractions(page);
    await menu(week.page).click();
    await week.page.getByRole("menuitem", { name: "Close the venue or part of it" }).click();
    const from = nextMonth(20);
    const to = nextMonth(26);
    await dateField(week.page).fill(from);
    await dateField(week.page).press("Enter");
    await endField(week.page).fill(to);
    // Enter reads the end date, and the End field becomes the range's To on that keydown, so a
    // Locator press would retry on the detached field. Pressed on the page, counted by hand.
    await page.keyboard.press("Enter");
    const typedEnter = 1;
    // The commit swaps the Date/End pair for a From/To pair (new DOM nodes) and moves focus onto
    // the new To field two animation frames later (CloseStepOne's `afterCalendar`); that focus
    // move is the one observable signal, outside the button's own text, that the swap has landed.
    // Reading close-primary's text without waiting on it races the swap under real browser timing
    // (#12433: close-primary read "Choose a date" once, right after midnight UTC, and passed on
    // rerun — a timing race, not a date-boundary bug: CI's runner is UTC, so a local-time pin was
    // already byte-identical to a UTC-anchored one there).
    await expect(week.page.getByRole("combobox", { name: "To" })).toBeFocused();
    await expect(page.getByTestId("close-primary")).toContainText(" – ");
    await week.page.getByTestId("close-primary").click();
    await expect.poll(() => posted.length).toBe(2);
    expect(posted[1]).toMatchObject({ rule: { startsOn: from, endsOn: to } });
    // PRD 7: target at most 6 (walkthrough 12), which counts each typed date as one step. This
    // counter counts a fill and its Enter apart, so the same 5 steps measure 7 (breakdown Notes).
    const steps = week.count() + typedEnter;
    test.info().annotations.push({
      type: "close for a week, interactions (agent stand-in)",
      description: `${steps} (ux.md walkthrough 12 counts 5 steps)`,
    });
    expect(steps).toBe(7);
  });

  test("each close target opens Close prefilled, and Back closes it with the selection kept", async ({
    mockedPage: page,
  }) => {
    await mockClosures(page);
    await mockBarSection(page);
    await pinMidMonth(page);
    const a = nextMonth(15);
    const b = nextMonth(16);
    const when = (d: Locator) => d.getByRole("combobox", { name: "When" });
    const checks: ReadonlyArray<readonly [string, (d: Locator) => Promise<void>]> = [
      ["venue", (d) => expect(d.getByTestId("close-primary")).toHaveText("Choose a date")],
      [
        "tonight",
        (d) =>
          expect(d.getByRole("button", { name: "Tonight" })).toHaveAttribute(
            "aria-pressed",
            "true"
          ),
      ],
      [
        a,
        (d) => expect(d.getByRole("combobox", { name: "Date", exact: true })).not.toHaveValue(""),
      ],
      [`${a}..${b}`, (d) => expect(when(d)).toHaveText("Date range")],
      [`dates:${a},${b}`, (d) => expect(when(d)).toHaveText("Several dates")],
      [
        "section:sec-bar",
        (d) => expect(d.getByText("One section: Bar", { exact: true })).toBeVisible(),
      ],
    ];
    for (const [target, check] of checks) {
      await page.goto(`availability?close=${target}`);
      await expect(closeDialog(page)).toBeVisible();
      await check(closeDialog(page));
    }

    // Opened from a selection on the calendar, Back closes Close and the selection is still there.
    await page.goto("availability/calendar?tab=calendar");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.locator(`[data-date="${a}"]`).click({ modifiers: ["ControlOrMeta"] });
    await page.locator(`[data-date="${b}"]`).click({ modifiers: ["ControlOrMeta"] });
    const bar = page.getByRole("group", { name: "Selected dates" });
    await bar.getByRole("button", { name: "Close…" }).click();
    await expect(closeDialog(page).getByRole("button", { name: "Close 2 dates" })).toBeVisible();
    await page.goBack();
    await expect(closeDialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/availability\/calendar\?tab=calendar$/);
    // The selection is intact: its bar is still up and its Close… is still on both dates.
    await bar.getByRole("button", { name: "Close…" }).click();
    await expect(closeDialog(page).getByRole("button", { name: "Close 2 dates" })).toBeVisible();
  });

  test("a Host with ?close=tonight or ?pause=1 gets no dialog, and the param goes", async ({
    mockedPage: page,
  }) => {
    await viewAsHost(page);
    await mockClosures(page);
    for (const search of ["?close=tonight", "?pause=1"]) {
      await page.goto(`availability${search}`);
      await expect(rowsHeading(page)).toBeVisible();
      await expect(page).toHaveURL(/\/availability$/);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(menu(page)).toHaveCount(0);
    }
  });
});

test.describe("History at its own address (C2.6)", () => {
  test("loading its address opens the page with focus on its heading, and View day opens that day on the calendar", async ({
    mockedPage: page,
  }) => {
    await mockDemoVenue(page);
    const day = localDay(5);
    await page.route(`${base}/availability/changes*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            total: 1,
            offset: 0,
            items: [
              {
                id: "chg-1",
                actorId: "auth0|someone-else",
                at: new Date().toISOString(),
                kind: "config",
                summary: "Availability updated: 1 added, 0 changed, 0 removed",
                affectedFrom: day,
                affectedTo: day,
                notifiedGuests: false,
                revertedById: null,
                revertible: true,
              },
            ],
          },
        }),
      })
    );
    await page.setViewportSize(DESKTOP);
    await page.goto("availability/history");
    const history = page.getByTestId("history-page");
    await expect(history).toBeVisible();
    // History is a page (#10277): focus lands on its level-1 heading, and the hub is not beneath it.
    await expect(page.getByRole("dialog", { name: "History" })).toHaveCount(0);
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText("History");
    await expect(heading).toBeFocused();
    await expect(history.getByRole("button", { name: "Undo" })).toBeVisible();

    await history.getByRole("button", { name: "View day" }).click();
    const dayName = new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`));
    await expect(page.getByRole("dialog", { name: new RegExp(dayName) })).toBeVisible();
    // The page reads ?date= once and drops it, so a reload does not reopen the day.
    await expect(page).toHaveURL(/\/availability\/calendar\?tab=calendar$/);
  });
});

test.describe("Availability hub: Seasonal hours list (E4.5)", () => {
  /** The demo venue's config with Weeknights (Mon-Thu) added; its regular rows are copied across. */
  async function serveWithWeeknights(page: Page) {
    const demo = buildAvailabilityConfigFixture().config as AvailabilityConfig;
    const copies = demo.scheduleServices.map((s) => ({
      ...s,
      id: `${s.id}-wk`,
      scheduleId: "wk",
    }));
    const config: AvailabilityConfig = {
      ...demo,
      schedules: [
        ...demo.schedules,
        { id: "wk", name: "Weeknights", kind: "alternate", isRegular: false },
      ],
      scheduleServices: [...demo.scheduleServices, ...copies],
      assignments: [
        ...demo.assignments,
        { id: "as-wk", scheduleId: "wk", weekdays: [1, 2, 3, 4], precedence: 1 },
      ],
    };
    await serveSharedConfig(page, createSharedConfig(config));
  }

  test("the delete reason is in the accessibility tree without hover, and compare is offered", async ({
    mockedPage: page,
  }) => {
    await serveWithWeeknights(page);
    await page.setViewportSize(DESKTOP);
    await page.goto("availability/seasonal");
    await expect(page.getByRole("heading", { level: 1, name: "Seasonal hours" })).toBeVisible();
    const del = page.getByRole("button", { name: "Delete Weeknights" });
    await expect(del).toBeDisabled();
    await expect(del).toHaveAccessibleDescription(/Can’t delete: used Mon–Thu/);
    await expect(page.getByText(/Can’t delete: used Mon–Thu/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Edit one service across all hours" })
    ).toBeVisible();
  });

  test("a venue with only regular hours shows the empty sentence and no compare link", async ({
    mockedPage: page,
  }) => {
    await serveSharedConfig(
      page,
      createSharedConfig(buildAvailabilityConfigFixture().config as AvailabilityConfig)
    );
    await page.setViewportSize(DESKTOP);
    await page.goto("availability/seasonal");
    await expect(
      page.getByText("No seasonal hours. Add hours for a season or a period, such as summer.")
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /across all hours/ })).toHaveCount(0);
  });
});
