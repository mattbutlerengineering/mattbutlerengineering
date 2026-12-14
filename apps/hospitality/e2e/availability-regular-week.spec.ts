import type { Locator, Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "./fixtures.js";
import { loadFixture } from "./api-mocks.js";
import { mockEmptyVenue } from "./helpers/empty-venue-mock.js";
import { weekPanel } from "./helpers/first-paint.js";
import {
  dinnerOnlyConfig,
  mockNoopPreview,
  nextMonthDay,
  pickerDay,
} from "./helpers/scenario-fixtures.js";
import { atLocal, localDay } from "./local-day.js";
import { MID_MONTH_DAY, pinMidMonth } from "./mid-month-clock.js";

/**
 * F-UW (docs/features/venue-availability/ux.md): changing the regular week must not open days the
 * venue is closed on, and leaving the form with unsaved edits asks before throwing them away.
 * The venue runs Tuesday to Saturday, so Sunday (0) and Monday (1) have no assignment.
 *
 * The form is Regular hours, a page of its own (`availability/hours`, #9944 S6a), with the start
 * date in its Starting field; it was the "Starting later…" drawer of the old Schedules layer.
 */

const TUE_SAT = [2, 3, 4, 5, 6];
/** A date picker's month grid is named for its month and year ("December 2026", "décembre 2026"). */
const MONTH_GRID = /^\p{L}+ \d{4}$/u;
const DINNER = { opensAt: 1020, lastSeatingAt: 1260, closesAt: 1380 };

function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (
    let d = new Date(`${from}T00:00:00Z`);
    d <= new Date(`${to}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

async function mockTueSatVenue(page: Page, dateRules: unknown[] = []) {
  const venues = JSON.parse(loadFixture("venues-list")) as { data: Array<{ id: string }> };
  const base = `**/api/v1/venues/${String(venues.data[0]?.id)}`;
  let saved: { changes: { upsert: { assignments?: Array<{ weekdays: number[] }> } } } | null = null;
  const json = (data: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data }),
  });

  await page.route(`${base}/availability/config`, (route) => {
    if (route.request().method() === "PUT") {
      saved = route.request().postDataJSON();
      return route.fulfill(json({ version: 8, changeId: "change-1" }));
    }
    return route.fulfill(
      json({
        config: {
          schedules: [{ id: "regular", name: "Regular week", kind: "regular", isRegular: true }],
          venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
          scheduleServices: [
            {
              id: "ss-dinner",
              scheduleId: "regular",
              venueServiceId: "vs-dinner",
              ...DINNER,
              seating: { version: 1, interval: 15 },
              bookingTypes: ["online", "phone"],
            },
          ],
          assignments: [{ id: "as", scheduleId: "regular", weekdays: TUE_SAT, precedence: 0 }],
          dateRules,
        },
        version: 7,
        source: "rows",
      })
    );
  });
  await page.route(`${base}/availability/days*`, (route) => {
    const url = new URL(route.request().url());
    const days = datesBetween(url.searchParams.get("from")!, url.searchParams.get("to")!).map(
      (serviceDate) => {
        const open = TUE_SAT.includes(new Date(`${serviceDate}T00:00:00Z`).getUTCDay());
        return {
          serviceDate,
          label: open ? "Regular week" : "Closed",
          scheduleId: open ? "regular" : null,
          serviceCount: open ? 1 : 0,
          closures: [],
          bookingOpen: { online: open, phone: open, waitlist: open },
        };
      }
    );
    return route.fulfill(json(days));
  });
  return { savedBody: () => saved };
}

/** Regular hours (`availability/hours`), painted: the week form the old "Starting later…" drawer held. */
async function openRegularHours(page: Page): Promise<Locator> {
  await page.goto("availability/hours");
  const panel = weekPanel(page);
  await expect(panel).toBeVisible();
  return panel;
}

/**
 * Picks the 15th of next month in the page's Starting field: a later start is an edit by itself
 * (the form is dirty and Save reads "Save from …"). The picker opens on today's month.
 */
async function startNextMonth(page: Page): Promise<void> {
  await weekPanel(page).getByRole("combobox", { name: "Starting" }).click();
  await page.getByRole("button", { name: "Next month" }).click();
  await pickerDay(page, nextMonthDay(15)).click();
}

test.describe("Change regular week (F-UW)", () => {
  test("a Tuesday to Saturday venue keeps Sunday and Monday closed", async ({ mockedPage }) => {
    const state = await mockTueSatVenue(mockedPage);
    const panel = await openRegularHours(mockedPage);

    await startNextMonth(mockedPage);
    await expect(
      mockedPage.getByText("This becomes your regular hours: open Tue–Sat.")
    ).toBeVisible();
    await panel.getByRole("button", { name: /^Save from / }).click();

    await expect.poll(() => state.savedBody()).not.toBeNull();
    const weekdays = state.savedBody()?.changes.upsert.assignments?.[0]?.weekdays;
    expect(weekdays).toEqual(TUE_SAT);
    expect(weekdays).not.toContain(0);
    expect(weekdays).not.toContain(1);
  });

  test("leaving Regular hours with unsaved edits asks first", async ({ mockedPage }) => {
    await mockTueSatVenue(mockedPage);
    const panel = await openRegularHours(mockedPage);
    const name = panel.getByRole("textbox", { name: "Service name" }).first();
    await name.fill("Dinner late");

    // The way back is the breadcrumb (#10781), not a header link.
    const back = mockedPage
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("button", { name: "Availability" });
    await back.click();
    const ask = mockedPage.getByRole("alertdialog", { name: "Discard your changes?" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await expect(mockedPage).toHaveURL(/\/availability\/hours$/);
    await expect(name).toHaveValue("Dinner late");

    await back.click();
    await mockedPage
      .getByRole("alertdialog", { name: "Discard your changes?" })
      .getByRole("button", { name: "Discard" })
      .click();
    await expect(mockedPage).toHaveURL(/\/availability$/);
    await expect(panel).toHaveCount(0);
  });

  test("browser Back asks first, and the prompt's buttons are clickable", async ({
    mockedPage,
  }) => {
    await mockTueSatVenue(mockedPage);
    await mockedPage.goto("availability");
    await mockedPage.getByRole("link", { name: "Edit Regular hours" }).click();
    const panel = weekPanel(mockedPage);
    await panel.getByRole("textbox", { name: "Service name" }).first().fill("Dinner late");

    await mockedPage.goBack();
    const ask = mockedPage.getByRole("alertdialog", { name: "Discard your changes?" });
    await expect(ask).toBeVisible();
    // A real click: the prompt must be on top of the page, not under it.
    await ask.getByRole("button", { name: "Discard" }).click();
    await expect(ask).toBeHidden();
    await expect(mockedPage).toHaveURL(/\/availability$/);
    await expect(panel).toHaveCount(0);
  });

  // F-UW.2 (#7982): the guest preview and the bookings the change would strand, before Save.
  test.describe("preview before saving", () => {
    const previewResult = {
      version: 7,
      days: [{ serviceDate: localDay(), added: [], removed: [1350] }],
      focusDay: {
        serviceDate: localDay(),
        label: "Special hours",
        scheduleId: null,
        closures: [],
        bookingOpen: { online: true, phone: true, waitlist: false },
        serviceCount: 1,
        services: [
          {
            venueServiceId: "vs-dinner",
            name: "Dinner",
            opensAt: 1020,
            lastSeatingAt: 1260,
            closesAt: 1380,
          },
        ],
      },
      stranded: {
        total: 1,
        offset: 0,
        items: [
          {
            id: "res-1",
            startTime: atLocal("22:30", localDay(1)),
            partySize: 4,
            reason: "outside_service",
          },
        ],
      },
    };

    const viewports = [
      { name: "desktop", size: { width: 1280, height: 720 } },
      { name: "phone", size: { width: 375, height: 812 } },
    ];
    for (const { name, size } of viewports) {
      test(`shows what guests will see and the stranded bookings, and fits (${name})`, async ({
        mockedPage,
      }) => {
        await mockedPage.setViewportSize(size);
        await mockTueSatVenue(mockedPage);
        await mockedPage.route("**/availability/preview*", (route) =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ data: previewResult }),
          })
        );
        const drawer = await openRegularHours(mockedPage);
        // Until something changes there is no draft to preview: the form's own Guest preview row
        // is the only one, closed.
        await expect(drawer.getByText(/would fall outside these hours/)).toHaveCount(0);

        await startNextMonth(mockedPage);

        await expect(drawer.getByText("Guest preview").first()).toBeVisible();
        const stranded = drawer.getByText("1 booking would fall outside these hours");
        await stranded.scrollIntoViewIfNeeded();
        await expect(stranded).toBeVisible();
        await expect(drawer.getByText(/party of 4/)).toBeVisible();

        // Fits: nothing in the form scrolls sideways (the service lines' clipped, visually hidden
        // separators are not content), and Save is still on screen.
        const overflow = await drawer.evaluate((el) => {
          const scrollers = [el, ...Array.from(el.querySelectorAll<HTMLElement>("*"))];
          return scrollers
            .filter(
              (n) =>
                n.scrollWidth > n.clientWidth + 1 &&
                n.clientWidth > 0 &&
                !n.className.toString().includes("visuallyHidden")
            )
            .map((n) => `${n.tagName}.${n.className} ${n.scrollWidth}>${n.clientWidth}`);
        });
        expect(overflow).toEqual([]);
        await expect(drawer.getByRole("button", { name: /^Save from / })).toBeInViewport();

        const results = await new AxeBuilder({ page: mockedPage })
          .include('[data-testid="week-panel"]')
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }

    test("fits a phone in French, where the labels run longest", async ({ mockedPage }) => {
      await mockedPage.setViewportSize({ width: 375, height: 812 });
      await mockTueSatVenue(mockedPage);
      await mockedPage.route("**/availability/preview*", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: previewResult }),
        })
      );
      await mockedPage.addInitScript(() => localStorage.setItem("mbe-hospitality-locale", "fr-CA"));
      const drawer = await openRegularHours(mockedPage);
      await expect(drawer.getByRole("combobox", { name: "Début" })).toBeVisible();
      // A renamed service is a draft, so the preview runs. (A later Début would do too, but the
      // picker's month button is named in rialto's words, not this catalog's.)
      await drawer.getByRole("textbox").first().fill("Souper");
      const stranded = drawer.getByText("1 réservation serait hors de ces heures");
      await stranded.scrollIntoViewIfNeeded();
      await expect(stranded).toBeVisible();
      await expect(
        mockedPage.getByRole("heading", { level: 1, name: "Heures habituelles" })
      ).toBeVisible();

      const wide = await drawer.evaluate((root) =>
        [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))]
          .filter(
            (n) =>
              n.clientWidth > 0 &&
              n.scrollWidth > n.clientWidth + 1 &&
              !String(n.className).includes("visuallyHidden")
          )
          .map(
            (n) =>
              `${n.tagName}.${String(n.className).slice(0, 30)} ${n.scrollWidth}>${n.clientWidth}`
          )
      );
      expect(wide).toEqual([]);
    });

    test("a failed preview says so and Save still works", async ({ mockedPage }) => {
      const state = await mockTueSatVenue(mockedPage);
      await mockedPage.route("**/availability/preview*", (route) =>
        route.fulfill({ status: 500, contentType: "application/problem+json", body: "{}" })
      );
      const panel = await openRegularHours(mockedPage);
      await startNextMonth(mockedPage);

      await expect(mockedPage.getByText("Preview unavailable")).toBeVisible();
      await expect(mockedPage.getByText(/You can still save/)).toBeVisible();
      await panel.getByRole("button", { name: /^Save from / }).click();
      await expect.poll(() => state.savedBody()).not.toBeNull();
    });
  });
});

/** The last day of the current month: far down a month grid, and still ahead of today. */
function lastDayOfThisMonth(): string {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).toLocaleDateString("en-CA");
}

/** Date `day` of the month the pinned clock sits in (`MID_MONTH_DAY`), as `YYYY-MM-DD`. */
function dayOfThisMonth(day: number): string {
  return `${MID_MONTH_DAY.slice(0, 8)}${String(day).padStart(2, "0")}`;
}

// #7981: Go to date (toolbar) and Use other hours (day drawer, #8691), at both widths and locales.
test.describe("navigation and day-drawer controls (#7981)", () => {
  const EN = {
    locale: "en-US",
    more: "More actions",
    goTo: "Go to date",
    go: "Go",
    date: "Date",
    use: "Use other hours…",
    useTitle: "Use another day’s hours",
    from: "Copy hours from",
  };
  const FR = {
    locale: "fr-CA",
    more: "Plus d’actions",
    goTo: "Aller à une date",
    go: "Aller",
    date: "Date",
    use: "Utiliser d’autres heures…",
    useTitle: "Utiliser les heures d’un autre jour",
    from: "Copier les heures du",
  };
  const SIZES = [
    { name: "desktop", size: { width: 1280, height: 720 } },
    { name: "phone", size: { width: 375, height: 812 } },
  ];
  const cases = SIZES.flatMap((s) => [EN, FR].map((words) => ({ ...s, ...words })));
  for (const c of cases) {
    test(`Go to date moves the calendar (${c.name}, ${c.locale})`, async ({ mockedPage }) => {
      await mockedPage.setViewportSize(c.size);
      await mockTueSatVenue(mockedPage);
      await mockedPage.addInitScript(
        (locale) => localStorage.setItem("mbe-hospitality-locale", locale),
        c.locale
      );
      await mockedPage.goto("availability?tab=calendar");
      await mockedPage.getByRole("button", { name: c.more }).click();
      await mockedPage.getByRole("menuitem", { name: c.goTo }).click();
      const dialog = mockedPage.getByRole("dialog", { name: c.goTo });
      await expect(dialog).toBeVisible();
      // The picker opens on this month; the last day is far down the grid or the agenda.
      const target = lastDayOfThisMonth();
      await dialog.getByLabel(c.date).click();
      await mockedPage.locator(`[role="gridcell"][data-date="${target}"]`).click();
      // The popover's own cells are the only gridcells that carry a date; none is left once it shuts.
      await expect(mockedPage.getByRole("grid", { name: MONTH_GRID })).toHaveCount(0);
      await dialog.evaluate((el) => el.setAttribute("data-axe-scope", ""));
      const results = await new AxeBuilder({ page: mockedPage })
        .include("[data-axe-scope]")
        .analyze();
      expect(results.violations).toEqual([]);
      await dialog.getByRole("button", { name: c.go, exact: true }).click();
      await expect(dialog).toBeHidden();
      // Focus lands on the day itself, which is really on screen (toBeVisible passes off screen).
      const cell = mockedPage.locator(`button[data-date="${target}"]`);
      await expect(cell).toBeFocused();
      await expect(cell).toBeInViewport({ ratio: 0.99 });
    });

    test(`Escape on Go to date puts focus back on the menu button (${c.name}, ${c.locale})`, async ({
      mockedPage,
    }) => {
      await mockedPage.setViewportSize(c.size);
      await mockTueSatVenue(mockedPage);
      await mockedPage.addInitScript(
        (locale) => localStorage.setItem("mbe-hospitality-locale", locale),
        c.locale
      );
      await mockedPage.goto("availability?tab=calendar");
      const more = mockedPage.getByRole("button", { name: c.more });
      await more.click();
      await mockedPage.getByRole("menuitem", { name: c.goTo }).click();
      const dialog = mockedPage.getByRole("dialog", { name: c.goTo });
      await expect(dialog).toBeVisible();
      // Visible is not yet listening: the dialog paints (at opacity 0) a commit before its effects
      // attach the Escape handler and move focus in. Focus inside is the sign it is ready, and
      // an Escape sent earlier is dropped, leaving the dialog open for good.
      await expect(dialog.getByLabel(c.date)).toBeFocused();
      await mockedPage.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(more).toBeFocused();
    });

    test(`Use another day's hours saves one date against the loaded version (${c.name}, ${c.locale})`, async ({
      mockedPage,
    }) => {
      await mockedPage.setViewportSize(c.size);
      await mockTueSatVenue(mockedPage);
      let sent: {
        expectedVersion: number;
        changes: { upsert: { dateRules?: Array<{ startsOn: string }> } };
      } | null = null;
      await mockedPage.route("**/availability/config", (route) => {
        if (route.request().method() !== "PUT") return route.fallback();
        sent = route.request().postDataJSON();
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: { version: 8, changeId: "change-2" } }),
        });
      });
      await mockedPage.route("**/availability/preview*", (route) =>
        route.fulfill({ status: 500, contentType: "application/problem+json", body: "{}" })
      );
      await mockedPage.addInitScript(
        (locale) => localStorage.setItem("mbe-hospitality-locale", locale),
        c.locale
      );
      // On the month's last day the phone list holds only today, so the day after is never there.
      await pinMidMonth(mockedPage);
      await mockedPage.goto("availability?tab=calendar");
      const day = dayOfThisMonth(Number(MID_MONTH_DAY.slice(8)) + 1);
      // Phone and tablet list the days; the grid is desktop only. Either way the date is a button.
      await mockedPage.locator(`button[data-date="${day}"]`).click();
      const drawer = mockedPage.getByRole("dialog").first();
      await drawer.getByRole("button", { name: c.use }).click();
      const dialog = mockedPage.getByRole("dialog", { name: c.useTitle });
      await expect(dialog).toBeVisible();
      // A Tuesday to Saturday day in this month other than the target, so it has hours to copy.
      let source = 1;
      while (
        !TUE_SAT.includes(new Date(`${dayOfThisMonth(source)}T00:00:00`).getDay()) ||
        dayOfThisMonth(source) === day
      ) {
        source += 1;
      }
      await dialog.getByLabel(c.from).click();
      await mockedPage.locator(`[role="gridcell"][data-date="${dayOfThisMonth(source)}"]`).click();
      await expect(mockedPage.getByRole("grid", { name: MONTH_GRID })).toHaveCount(0);
      await dialog.evaluate((el) => el.setAttribute("data-axe-scope", ""));
      const results = await new AxeBuilder({ page: mockedPage })
        .include("[data-axe-scope]")
        .analyze();
      expect(results.violations).toEqual([]);
      await dialog.getByRole("button", { name: /^(Apply to|Appliquer à) 1 date$/ }).click();
      await expect.poll(() => sent).not.toBeNull();
      expect(sent!.expectedVersion).toBe(7);
      expect(sent!.changes.upsert.dateRules?.every((r) => r.startsOn === day)).toBe(true);
    });
  }
});

/**
 * Today if it is a Tuesday to Saturday, else the Saturday just gone, so the date has regular
 * hours under its rule. The test holds the clock at local noon on it (`holdClockOn`), which makes
 * it the app's today: inside the month the calendar opens on, and not a read-only past date. A
 * day ahead can fall in next month, which neither the month view nor the phone list renders
 * (28 to 30 Nov 2026), and a clock held ahead of the real one ends the session, so the day is
 * never later than today.
 */
function latestOpenDay(): string {
  for (let back = 0; back <= 2; back += 1) {
    const day = localDay(-back);
    if (TUE_SAT.includes(new Date(`${day}T00:00:00`).getDay())) return day;
  }
  throw new Error("no open day in the last three");
}

/** Noon on a UTC or American runner is the same calendar day in the venue's zone (New York). */
async function holdClockOn(page: Page, day: string): Promise<void> {
  await page.clock.setFixedTime(new Date(`${day}T12:00:00`));
}

// #7981: Remove and Edit in the drawer's "Why this day", at both widths and locales.
test.describe("Why this day: Remove and Edit special hours (#7981)", () => {
  const EN = {
    locale: "en-US",
    remove: /^Remove special hours/,
    removeTitle: /^Remove special hours/,
    confirm: "Remove",
    edit: /^Edit hours for/,
    service: /^Edit Dinner/,
  };
  const FR = {
    locale: "fr-CA",
    remove: /^Retirer l’horaire spécial/,
    removeTitle: /^Retirer l’horaire spécial/,
    confirm: "Retirer",
    edit: /^Modifier l’horaire du/,
    service: /^Modifier Dinner/,
  };
  const SIZES = [
    { name: "desktop", size: { width: 1280, height: 720 } },
    { name: "phone", size: { width: 375, height: 812 } },
  ];
  const specialHours = (day: string) => ({
    id: "sh-1",
    kind: "special_hours",
    targetKind: "venue",
    startsOn: day,
    endsOn: day,
    payload: {
      version: 1,
      services: [
        {
          venueServiceId: "vs-dinner",
          opensAt: 1020,
          lastSeatingAt: 1200,
          closesAt: 1320,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
      ],
    },
  });

  for (const s of SIZES) {
    for (const c of [EN, FR]) {
      const label = `${s.name}, ${c.locale}`;

      test(`Remove asks with an alertdialog, then saves against the loaded version (${label})`, async ({
        mockedPage,
      }) => {
        await mockedPage.setViewportSize(s.size);
        const day = latestOpenDay();
        await holdClockOn(mockedPage, day);
        await mockTueSatVenue(mockedPage, [specialHours(day)]);
        let sent: {
          expectedVersion: number;
          changes: { remove: { dateRules?: string[] } };
        } | null = null;
        await mockedPage.route("**/availability/config", (route) => {
          if (route.request().method() !== "PUT") return route.fallback();
          sent = route.request().postDataJSON();
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ data: { version: 8, changeId: "change-3" } }),
          });
        });
        await mockedPage.route("**/availability/preview*", (route) =>
          route.fulfill({ status: 500, contentType: "application/problem+json", body: "{}" })
        );
        await mockedPage.addInitScript(
          (locale) => localStorage.setItem("mbe-hospitality-locale", locale),
          c.locale
        );
        await mockedPage.goto("availability?tab=calendar");
        await mockedPage.locator(`button[data-date="${day}"]`).click();
        const drawer = mockedPage.getByRole("dialog").first();
        const remove = drawer.getByRole("button", { name: c.remove });
        await remove.scrollIntoViewIfNeeded();
        await expect(remove).toBeInViewport();
        const drawerAxe = await new AxeBuilder({ page: mockedPage })
          .include('[role="dialog"]')
          .analyze();
        expect(drawerAxe.violations).toEqual([]);

        await remove.click();
        const ask = mockedPage.getByRole("alertdialog", { name: c.removeTitle });
        await expect(ask).toBeVisible();
        // Not the dialog's fade-in half way through. Polled for its end state rather than awaiting
        // each `Animation.finished`: framer-motion (motion-dom's NativeAnimation) calls `cancel()`
        // on its own WAAPI animation when it finishes or is interrupted, and a cancelled
        // animation's `finished` rejects with AbortError.
        await expect
          .poll(() =>
            ask.evaluate(
              (el) =>
                getComputedStyle(el).opacity === "1" &&
                el.getAnimations({ subtree: true }).every((a) => a.playState !== "running")
            )
          )
          .toBe(true);
        const askAxe = await new AxeBuilder({ page: mockedPage })
          .include('[role="alertdialog"]')
          .analyze();
        expect(askAxe.violations).toEqual([]);
        await ask.getByRole("button", { name: c.confirm, exact: true }).click();
        await expect.poll(() => sent).not.toBeNull();
        expect(sent!.expectedVersion).toBe(7);
        expect(sent!.changes.remove.dateRules).toEqual(["sh-1"]);
        await expect(ask).toBeHidden();
      });

      test(`Edit moves focus to the day's editor, in view (${label})`, async ({ mockedPage }) => {
        await mockedPage.setViewportSize(s.size);
        const day = latestOpenDay();
        await holdClockOn(mockedPage, day);
        await mockTueSatVenue(mockedPage, [specialHours(day)]);
        await mockedPage.addInitScript(
          (locale) => localStorage.setItem("mbe-hospitality-locale", locale),
          c.locale
        );
        await mockedPage.goto("availability?tab=calendar");
        await mockedPage.locator(`button[data-date="${day}"]`).click();
        const drawer = mockedPage.getByRole("dialog").first();
        await drawer.getByRole("button", { name: c.edit }).click();
        // Edit opens the editor on its rows (#8752): the read view's "Edit Dinner" button is gone,
        // and focus is in the first field of the service's row.
        await expect(drawer.getByRole("button", { name: c.service })).toHaveCount(0);
        const editor = drawer.getByTestId("service-row").first().getByRole("combobox").first();
        await expect(editor).toBeFocused();
        // Not `ratio: 1`: with the brand fonts loaded, rows sit on fractional pixels and the
        // field can land 1/32 px past the drawer's edge (measured 0.99929 on phone, fr-CA).
        await expect(editor).toBeInViewport({ ratio: 0.99 });
      });
    }
  }
});

// #7981: the name suggested from the dates (ux.md F-UW), both widths and locales. A dated, named
// period is seasonal hours now, so the suggestion is the Seasonal hours editor's
// (`availability/seasonal/new`); Regular hours has a start date only and asks for no name.
test.describe("Seasonal hours: name suggestion (#7981)", () => {
  const SIZES = [
    { width: 1280, height: 720 },
    { width: 375, height: 812 },
  ];
  for (const size of SIZES) {
    for (const locale of ["en-US", "fr-CA"]) {
      test(`one tap fills the name (${size.width}px, ${locale})`, async ({ mockedPage }) => {
        const fr = locale === "fr-CA";
        await mockedPage.setViewportSize(size);
        await mockTueSatVenue(mockedPage);
        await mockedPage.addInitScript(
          (tag) => localStorage.setItem("mbe-hospitality-locale", tag),
          locale
        );
        await mockedPage.goto("availability/seasonal/new");
        const editor = mockedPage.getByTestId("seasonal-editor");
        await expect(editor).toBeVisible();
        // Ending first, so no preview starts before the name is typed or suggested. The page's
        // dates are typed fields: Arrow Down opens the calendar.
        await mockedPage.getByLabel(fr ? /^Fin/ : "Ending").press("ArrowDown");
        await mockedPage.locator(`[role="gridcell"][data-date="${lastDayOfThisMonth()}"]`).click();
        await mockedPage.waitForFunction(() =>
          document.getAnimations().every((a) => a.playState !== "running")
        );
        await mockedPage.getByLabel(fr ? /^Début/ : "Starting").press("ArrowDown");
        // The open calendar popover is part of what axe reads.
        const grid = mockedPage.getByRole("grid", { name: MONTH_GRID });
        await expect(grid).toBeVisible();
        await mockedPage.waitForFunction(() =>
          document.getAnimations().every((a) => a.playState !== "running")
        );
        await grid.evaluate((el) =>
          (el.closest('[role="dialog"]') ?? el).setAttribute("data-axe-scope", "")
        );
        const popover = await new AxeBuilder({ page: mockedPage })
          .include("[data-axe-scope]")
          .analyze();
        expect(popover.violations).toEqual([]);
        await mockedPage.locator(`[role="gridcell"][data-date="${localDay()}"]`).click();
        const chip = mockedPage.getByRole("button", { name: fr ? /^Utiliser « / : /^Use “/ });
        await chip.scrollIntoViewIfNeeded();
        await expect(chip).toBeInViewport();
        // The popover is still fading out: axe must not read it half way.
        await mockedPage.waitForFunction(() =>
          document.getAnimations().every((a) => a.playState !== "running")
        );
        await editor.evaluate((el) => el.setAttribute("data-axe-scope-2", ""));
        const results = await new AxeBuilder({ page: mockedPage })
          .include("[data-axe-scope-2]")
          .analyze();
        expect(results.violations).toEqual([]);
        await chip.click();
        await expect(
          mockedPage.getByLabel(fr ? /^Nom des heures saisonnières/ : /Seasonal hours name/)
        ).not.toHaveValue("");
        await expect(chip).toBeHidden();
      });
    }
  }
});

test.describe("Saving the regular week again and again (#8688)", () => {
  test("three saves on a one-schedule venue leave nothing under Seasonal hours", async ({
    mockedPage: page,
  }) => {
    await page.clock.setFixedTime(new Date(`${localDay()}T12:00:00`));
    // Each PUT is applied on top of the rows already saved, as the service does.
    await mockEmptyVenue(page, { derive: true, config: dinnerOnlyConfig() });
    await mockNoopPreview(page);
    const panel = weekPanel(page);
    // `dinnerOnlyConfig()` closes at 10:00 PM.
    let saved = "10:00 PM";

    for (const closes of ["10:30 PM", "11:00 PM", "11:30 PM"]) {
      // Each save returns to the hub, so each round opens Regular hours again. Dinner is the only
      // service, so its line is the open one, reading the close saved before.
      await page.goto("availability/hours");
      await expect(
        panel.getByRole("button", { name: new RegExp(`^Dinner ?, .*–${saved}`), expanded: true })
      ).toBeVisible();
      await panel.getByRole("combobox", { name: "Closes" }).first().click();
      await page
        .getByRole("listbox", { name: "Closes" })
        .getByRole("option", { name: closes, exact: true })
        .click();
      const put = page.waitForResponse(
        (r) => r.url().includes("/availability/config") && r.request().method() === "PUT"
      );
      await panel.getByRole("button", { name: "Save", exact: true }).click();
      expect((await put).ok()).toBe(true);
      // The save lands on the hub, whose first row reads the new close.
      await expect(page).toHaveURL(/\/availability$/);
      await expect(page.getByTestId("hub-row-1")).toContainText(closes);
      saved = closes;
    }
    // The superseded regular weeks are not listed as seasonal hours (the old "Other seasonal
    // hours" list is the Seasonal hours page now).
    await page.goto("availability/seasonal");
    await expect(
      page.getByText("No seasonal hours. Add hours for a season or a period, such as summer.")
    ).toBeVisible();
  });
});
