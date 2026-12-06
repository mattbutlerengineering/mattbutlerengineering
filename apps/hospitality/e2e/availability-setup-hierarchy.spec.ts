import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { buildVenueTeamFixture, loadFixture } from "./api-mocks.js";
import { mockClosures } from "./helpers/close-mock.js";
import type { AvailabilityConfigResponse } from "./helpers/close-mock.js";
import { RESOURCE_TYPES, editorsVisibleOn } from "./helpers/editor-surfaces.js";
import type { ResourceType } from "./helpers/editor-surfaces.js";
import { mockEmptyVenue } from "./helpers/empty-venue-mock.js";
import { countFirstPaintControls, weekPanel } from "./helpers/first-paint.js";
import { countInteractions } from "./helpers/interaction-counter.js";
import {
  TWO_SERVICE_VARIED_WEEK_BASELINE_7C051456F,
  setTwoServiceVariedWeek,
  setUniformBistroWeek,
} from "./helpers/quick-setup-scenarios.js";
import {
  calendarPaint,
  captureConfigPuts,
  firstPaint,
  mockNoopPreview,
  nextMonthDay,
  pickerDay,
  pinToday,
} from "./helpers/scenario-fixtures.js";
import { localDay } from "./local-day.js";

/**
 * Setup hierarchy end to end (breakdown "Setup hierarchy end-to-end scenarios", checks a-e,
 * adapted to the layered `/availability` of the 2026-11-08 amendment), PRD 2, 3, 7, 9, 10, 15, 21
 * and 23.
 *
 * Counts are agent stand-in evidence on a local run with a synthetic OIDC session; the hand-timing
 * bar (<= 5 minutes) stays an Owner-only check. The "before" numbers (check (a)'s editor table and
 * check (b)'s interaction count) were measured on a throwaway worktree of origin/main @ 7c051456f
 * with the same signatures and the same script, and are encoded below as the expected pre-change
 * values; the "after" numbers are asserted live.
 */

const PHONE = { width: 375, height: 812 } as const;

const PRIMARY_WEEK = "Regular hours: week form";
const SEASONAL_EDITOR = "Seasonal hours editor";
const DAY_EDITOR = "Day drawer: day editor (Copy day)";
const QUICK_SETUP_CARD = "Quick-setup card (empty venue)";
const PRIMARY_CLOSE = "Close dialog";
const PRIMARY_BOOKING = "Booking rules drawer";
const PRIMARY_NEW_FLOOR_PLAN = "Floor Plan: New Floor Plan dialog";
const PRIMARY_FLOOR_PLAN_EDITOR = "Floor Plan: editor";

/** The one editor each resource type of PRD criterion 1 is edited in. */
const PRIMARY_EDITOR: Readonly<Record<ResourceType, string>> = {
  weeklyHours: PRIMARY_WEEK,
  services: PRIMARY_WEEK,
  specialDates: PRIMARY_CLOSE,
  booking: PRIMARY_BOOKING,
  floorPlan: PRIMARY_NEW_FLOOR_PLAN,
  sections: PRIMARY_NEW_FLOOR_PLAN,
  tables: PRIMARY_FLOOR_PLAN_EDITOR,
};

/**
 * Frames of the primary editor that still host its form, which PRD 2 allows ("Copy day and quick
 * setup may stay as actions inside the primary editor's flow"; ux.md counts the seasonal hours
 * editor as a frame of the one form). The table asserts every one still hosts the form, so a
 * stale entry fails. The "Starting later…" drawer was one until its start date became Regular
 * hours' own Starting field, and "Add a schedule…" became the Seasonal hours editor's page
 * (#9944 S6a).
 */
const IN_FLOW: Readonly<Record<ResourceType, readonly string[]>> = {
  weeklyHours: [SEASONAL_EDITOR, DAY_EDITOR, QUICK_SETUP_CARD],
  services: [SEASONAL_EDITOR, QUICK_SETUP_CARD],
  specialDates: [],
  booking: [],
  floorPlan: [],
  sections: [],
  tables: [],
};

/**
 * "Before": editors per resource type on origin/main @ 7c051456f, as the surfaces that host the
 * type's writable form with no further navigation (`helpers/editor-surfaces.ts` signatures, a
 * throwaway worktree run, one-schedule fixture venue plus the empty venue). The onboarding wizard
 * steps are not driven by the e2e (see the PR body); they are counted from the code, where the
 * hours, Settings and Floor plan steps each render their form, and are marked (code).
 */
const BEFORE_7C051456F: Readonly<
  Record<ResourceType, { readonly count: number; readonly surfaces: readonly string[] }>
> = {
  weeklyHours: {
    count: 5,
    surfaces: [
      "Change regular week… drawer",
      "Create another schedule… editor",
      "day drawer editor (Copy day)",
      "quick-setup card",
      "onboarding hours step (code)",
    ],
  },
  services: {
    count: 4,
    surfaces: [
      "Change regular week… drawer",
      "Create another schedule… editor",
      "quick-setup card",
      "onboarding hours step (code)",
    ],
  },
  specialDates: { count: 1, surfaces: ["Close dialog (toolbar Close… and the day drawer)"] },
  booking: {
    count: 2,
    surfaces: ["Booking rules drawer", "onboarding Settings step (code)"],
  },
  floorPlan: {
    count: 2,
    surfaces: ["New Floor Plan dialog", "onboarding Floor plan step (code)"],
  },
  sections: {
    count: 2,
    surfaces: ["New Floor Plan dialog (room template)", "onboarding Floor plan step (code)"],
  },
  tables: {
    count: 2,
    surfaces: ["floor plan editor (+ Add Table)", "onboarding Floor plan step (code)"],
  },
};

/** Registered after mockApi, so it wins: the viewer is a Host at the venue. */
async function viewAsHost(page: Page): Promise<void> {
  await page.route(/\/api\/v1\/venues\/[^/?]+\/team$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: { ...buildVenueTeamFixture(), viewerRole: "host" } }),
    })
  );
}

/**
 * The floor plan's sections as the sections read serves them. `add()` puts the Bar section on the
 * floor plan, as the demo's "add one section" does (the floor plan editor's section authoring is
 * outside this scenario); `present` starts it there for the specs that only need a section to name.
 */
async function mockBarSection(
  page: Page,
  options: { readonly present?: boolean } = {}
): Promise<{ readonly add: () => void }> {
  let present = options.present ?? true;
  await page.route(/\/api\/v1\/floor-plan-sections(\?|$)/, (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const at = "2026-01-01T00:00:00.000Z";
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: present
          ? [
              {
                id: "sec-bar",
                venueId: "ven_e2e_001",
                floorPlanId: "fp_e2e_001",
                name: "Bar",
                color: "#8b7355",
                displayOrder: 0,
                createdAt: at,
                updatedAt: at,
              },
            ]
          : [],
      }),
    });
  });
  return {
    add: () => {
      present = true;
    },
  };
}

/** The fixture venue's floor plan, over `mockEmptyVenue`'s "no floor plan yet" (the later route wins). */
async function mockMainFloorPlan(page: Page): Promise<void> {
  await page.route("**/api/v1/floor-plans?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: loadFixture("floor-plans-list"),
    })
  );
}

/** The fixture venue with no booking rules set, so every node of the empty venue is unset. */
async function withoutBookingRules(page: Page): Promise<void> {
  const venues = JSON.parse(loadFixture("venues-list")) as {
    data: Array<Record<string, unknown>>;
    pagination: Record<string, unknown>;
  };
  await page.route("**/api/v1/venues?*", (route) => {
    const data = venues.data.map((venue) => ({ ...venue, operatingHours: null, settings: null }));
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data, pagination: venues.pagination }),
    });
  });
}

/** Opens the hub and returns the config it was served, so a later mock can carry on from it. */
async function openHubWithConfig(page: Page): Promise<{
  readonly served: AvailabilityConfigResponse;
  readonly regularHours: Locator;
}> {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => /\/availability\/config$/.test(r.url()) && r.request().method() === "GET"
    ),
    page.goto("availability"),
  ]);
  const { data } = (await response.json()) as { data: AvailabilityConfigResponse };
  return { served: data, regularHours: page.getByTestId("hub-row-1") };
}

/** The Availability rail in the sidebar (#9944): the tree the Availability map once showed. */
const rail = (page: Page): Locator =>
  page.getByRole("navigation", { name: "Availability sections" });

test.describe("Setup hierarchy: the layered Availability page", () => {
  test.beforeEach(async ({ mockedPage }) => {
    await pinToday(mockedPage);
  });

  test("(a) each resource type has one primary editor, reached from the hub", async ({
    mockedPage: page,
  }) => {
    await mockNoopPreview(page);
    await page.goto("availability");
    await expect(page.getByRole("heading", { level: 1, name: "Availability" })).toBeVisible();

    // Regular week: the week form at Regular hours (availability-hub E4.4). No drawer.
    await rail(page).getByRole("link", { name: "Regular hours" }).click();
    await expect(page).toHaveURL(/\/availability\/hours$/);
    await expect(weekPanel(page)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Schedules: the Seasonal hours list.
    await rail(page).getByRole("link", { name: "Seasonal hours" }).click();
    await expect(page).toHaveURL(/\/availability\/seasonal$/);

    // Special dates: a page of its own (#9944 S2c), no longer a layer of the calendar.
    await rail(page).getByRole("link", { name: "Special dates" }).click();
    await expect(page).toHaveURL(/\/availability\/special-dates/);
    await expect(page.getByRole("heading", { level: 1, name: "Special dates" })).toBeVisible();

    // Booking: its drawer, at the address the Availability hub opens it at (availability-hub C2.5).
    await rail(page).getByRole("link", { name: "Booking rules" }).click();
    await expect(page).toHaveURL(/\/availability\/booking-rules$/);
    await expect(page.getByTestId("booking-rules-page")).toBeVisible();
    await page.getByTestId("booking-rules-page").getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/\/availability$/);
  });

  test("(a) editors per resource type: before on 7c051456f, after is one primary editor each", async ({
    mockedPage: page,
  }) => {
    test.slow();
    await mockNoopPreview(page);
    const hosts = new Map<ResourceType, readonly string[]>();
    const visit = async (surface: string) => {
      for (const type of await editorsVisibleOn(page)) {
        hosts.set(type, [...(hosts.get(type) ?? []), surface]);
      }
    };

    await page.goto("availability");
    await expect(page.getByRole("heading", { level: 1, name: "Availability" })).toBeVisible();
    await visit("Availability hub");
    await firstPaint(page);
    // The services are lines; Regular hours opens with the first one's open: the form's own editor.
    await expect(weekPanel(page).getByRole("combobox", { name: "Opens" })).toBeVisible();
    await visit(PRIMARY_WEEK);
    await page.goto("availability/seasonal/new");
    await expect(page.getByRole("textbox", { name: /Seasonal hours name/ })).toBeVisible();
    await visit(SEASONAL_EDITOR);
    await page.goto("availability/special-dates");
    await expect(page.getByRole("heading", { level: 1, name: "Special dates" })).toBeVisible();
    await visit("Special dates page");
    await calendarPaint(page);
    await expect(page.getByRole("grid")).toBeVisible();
    await visit("Calendar");
    await page
      .locator(`[data-date="${localDay(2)}"]`)
      .first()
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await visit("Day drawer");
    await page.getByRole("dialog").getByRole("button", { name: "Edit Dinner" }).click();
    await expect(page.getByRole("button", { name: "Copy hours…" })).toBeVisible();
    await visit(DAY_EDITOR);
    await page.keyboard.press("Escape");
    await page.goto("availability?tab=calendar");
    await page.getByRole("button", { name: "Close…", exact: true }).click();
    await expect(page.getByRole("dialog", { name: /^Close / })).toBeVisible();
    await visit(PRIMARY_CLOSE);
    await page.keyboard.press("Escape");
    // Booking rules has its own address under the hub (availability-hub C2.5), not a ⋯ entry.
    await page.goto("availability/booking-rules");
    await expect(page.getByTestId("booking-rules-page")).toBeVisible();
    await visit(PRIMARY_BOOKING);
    await page.goto("availability/floor-plans");
    await page.getByRole("button", { name: /New Floor Plan/i }).click();
    await expect(page.getByRole("dialog", { name: /floor plan/i })).toBeVisible();
    await visit(PRIMARY_NEW_FLOOR_PLAN);
    await page.keyboard.press("Escape");
    await page.goto("availability/floor-plans/fp_e2e_001");
    await expect(page.getByRole("button", { name: /Add Table/i })).toBeVisible();
    await visit(PRIMARY_FLOOR_PLAN_EDITOR);
    await mockEmptyVenue(page, { derive: true });
    await page.goto("availability/calendar");
    await expect(page.getByRole("heading", { name: "Set your regular hours" })).toBeVisible();
    await visit(QUICK_SETUP_CARD);

    const rows = RESOURCE_TYPES.map((type) => {
      const where = hosts.get(type) ?? [];
      const inFlow = IN_FLOW[type];
      return {
        type,
        where,
        inFlow,
        // A surface hosting the form that is neither the primary editor nor a frame opened from it.
        extra: where.filter(
          (surface) => surface !== PRIMARY_EDITOR[type] && !inFlow.includes(surface)
        ),
      };
    });
    test.info().annotations.push({
      type: "editors per resource type (before @ 7c051456f / after)",
      description: rows
        .map(
          (row) =>
            `${row.type}: ${BEFORE_7C051456F[row.type].count} / ${1 + row.extra.length}` +
            ` (surfaces hosting the form after: ${row.where.length})`
        )
        .join("; "),
    });
    for (const row of rows) {
      // The primary editor hosts the form, each declared frame really hosts it (no stale entry),
      // and nothing else does: the "after" count is the primary plus any surface that is neither.
      expect(row.where, row.type).toContain(PRIMARY_EDITOR[row.type]);
      expect(row.where, row.type).toEqual(expect.arrayContaining([...row.inFlow]));
      expect(row.extra, row.type).toEqual([]);
      expect(1 + row.extra.length, row.type).toBe(1);
      expect(BEFORE_7C051456F[row.type].surfaces, row.type).toHaveLength(
        BEFORE_7C051456F[row.type].count
      );
    }
  });

  test("(b) an empty venue: a two-service varied week in quick setup, then one section blocked for one date", async ({
    mockedPage: page,
  }) => {
    test.slow();
    await mockBarSection(page);
    const venue = await mockEmptyVenue(page, { derive: true });
    await page.goto("availability/calendar");
    await expect(page.getByRole("heading", { name: "Set your regular hours" })).toBeVisible();
    const quickSetup = countInteractions(page);

    // Lunch Mon–Fri, Dinner Tue–Sun closing 12:00 AM on Fri–Sat (the demo week without Brunch).
    await setTwoServiceVariedWeek(quickSetup.page);
    await quickSetup.page.getByRole("button", { name: "Save and open bookings" }).click();
    await expect.poll(() => venue.savedBody()).not.toBeNull();
    // No more interactions than the same script on the unchanged quick-setup form of 7c051456f
    // (14, Save included); measured on a throwaway worktree, see the PR body.
    test.info().annotations.push({
      type: "interactions (agent stand-in)",
      description: `(b) two-service varied week in quick setup: ${quickSetup.count()} (7c051456f: ${TWO_SERVICE_VARIED_WEEK_BASELINE_7C051456F})`,
    });
    expect(quickSetup.count()).toBeLessThanOrEqual(TWO_SERVICE_VARIED_WEEK_BASELINE_7C051456F);

    // Then block one named section for one date, through the entry the hub uses.
    const closeDay = nextMonthDay(24);
    const closures = await mockClosures(page);
    await page.goto("availability?from=setup&closeSection=sec-bar");
    const dialog = page.getByRole("dialog", { name: /^Close / });
    await expect(dialog.getByText("One section: Bar", { exact: true })).toBeVisible();
    await dialog.getByRole("combobox", { name: "Date", exact: true }).press("ArrowDown");
    await page.getByRole("button", { name: "Next month" }).click();
    await pickerDay(page, closeDay).click();
    await dialog.getByTestId("close-primary").click();
    await expect.poll(() => closures.saved()).not.toBeNull();
    expect(closures.saved()).toMatchObject({
      rule: { kind: "closure", targetKind: "tables", sectionId: "sec-bar", startsOn: closeDay },
    });
  });

  test("(c) Tonight, Compare services, History, Booking rules, Change regular week, Copy day, Special dates and the guest-view strip are reachable and act", async ({
    mockedPage: page,
  }) => {
    const puts = await captureConfigPuts(page);
    await mockNoopPreview(page);

    // Booking rules: the hub's row 5, at its own address (availability-hub C2.5).
    await page.goto("availability");
    await page.getByRole("link", { name: "Edit Booking rules" }).click();
    await expect(page.getByTestId("booking-rules-page")).toBeVisible();
    await page.getByTestId("booking-rules-page").getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/\/availability$/);
    // History: the hub's History link, a page at its own address (availability-hub C2.6).
    await page.route(/\/api\/v1\/venues\/[^/?]+\/availability\/changes(\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { total: 0, offset: 0, items: [] } }),
      })
    );
    await page.getByTestId("hub-history").click();
    await expect(page.getByTestId("history-page")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("history-page")).toHaveCount(0);
    await firstPaint(page);

    // Guest-view strip: one closed row under the week form until the Manager asks for it.
    await weekPanel(page).getByRole("button", { name: "Guest preview" }).click();
    const strip = page.getByRole("complementary", { name: "Guest preview" });
    await expect(strip).toBeVisible();

    // Compare services: the calendar header's ⋯, which opens its page.
    await calendarPaint(page);
    const more = page.getByRole("button", { name: "More actions" });
    await more.click();
    await page.getByRole("menuitem", { name: "Compare services" }).click();
    await expect(page).toHaveURL(/\/availability\/seasonal\/compare$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Edit one service across all hours" })
    ).toBeVisible();

    // Change regular week: edit in place and save (today's date), no drawer.
    await firstPaint(page);
    await weekPanel(page)
      .getByRole("button", { name: /^Dinner ?, / })
      .click();
    await weekPanel(page).getByRole("combobox", { name: "Closes" }).first().click();
    await page
      .getByRole("listbox", { name: "Closes" })
      .getByRole("option", { name: "10:00 PM", exact: true })
      .click();
    await weekPanel(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => puts.bodies().length).toBe(1);
    // The save returns to the hub.
    await expect(page).toHaveURL(/\/availability$/);

    // Special dates: one interaction, through the rail, from any Availability page.
    await rail(page).getByRole("link", { name: "Special dates" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Special dates" })).toBeVisible();

    // Copy day: inside the day drawer on the calendar.
    await calendarPaint(page);
    await page
      .locator(`[data-date="${localDay(2)}"]`)
      .first()
      .click();
    await page.getByRole("dialog").getByRole("button", { name: "Edit Dinner" }).click();
    await expect(page.getByRole("button", { name: "Copy hours…" })).toBeVisible();
  });

  test("(c) Tonight is one click from the Timeline header", async ({ mockedPage: page }) => {
    await page.goto("timeline");
    // Scoped: the sidebar has a "Tonight" section button of its own.
    const header = page.getByTestId("date-navigation");
    await header.getByRole("button", { name: /^Tonight/ }).click();
    await expect(page.getByRole("button", { name: "Apply", exact: true }).first()).toBeVisible();
  });

  test("(e) a Host sees no editor on the hub, the nav or the Availability page", async ({
    mockedPage: page,
  }) => {
    await mockEmptyVenue(page, { derive: true });
    await viewAsHost(page);
    await page.goto("availability");
    await expect(page.getByRole("heading", { level: 1, name: "Availability" })).toBeVisible();
    await expect(
      page.getByRole("main").getByRole("button", {
        name: /set up|edit|change|close|add|move|rules|compare|create|open/i,
      })
    ).toHaveCount(0);
    await expect(
      page.getByRole("navigation").getByRole("button", { name: /set up|edit|close|add/i })
    ).toHaveCount(0);
  });

  test("(e) a Host is sent from the floor plan editor routes back to Availability", async ({
    mockedPage: page,
  }) => {
    await viewAsHost(page);
    for (const path of ["floor-plans", "floor-plans/fp_e2e_001"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/availability$/);
      await expect(page.getByRole("heading", { level: 1, name: "Availability" })).toBeVisible();
    }
  });

  test("(e) a Host's Availability page is read-only: Calendar and Special dates, Go to date only", async ({
    mockedPage: page,
  }) => {
    await viewAsHost(page);
    await page.goto("availability/calendar");
    await expect(page.getByRole("grid")).toBeVisible();
    // The rail offers a Host Special dates to read, and neither hours editor.
    await expect(rail(page).getByRole("link", { name: "Special dates" })).toBeVisible();
    await expect(rail(page).getByRole("link", { name: "Regular hours" })).toHaveCount(0);
    await expect(rail(page).getByRole("link", { name: "Seasonal hours" })).toHaveCount(0);
    await expect(page.getByTestId("week-panel")).toHaveCount(0);
    for (const name of ["Close…", "Pause online booking"]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    }
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Go to date"]);
  });
});

test.describe("First paint and night-of actions (PRD 15, 21)", () => {
  test.beforeEach(async ({ mockedPage }) => {
    await pinToday(mockedPage);
  });

  test("PRD 15: a Manager's first paint has at most 9 actionable controls outside the week panel", async ({
    mockedPage: page,
  }) => {
    await firstPaint(page);
    const { count, controls } = await countFirstPaintControls(page, weekPanel(page));

    test.info().annotations.push({
      type: "first paint controls (agent stand-in)",
      description: `${count} outside the week panel: ${controls.join(" | ")}`,
    });
    // 9, not 8 (availability-phone-tonight prd.md criterion 4): the Today line's "Change tonight"
    // link is one control. (8, not 7, since availability-scenario-ux: the Booking line is a button.)
    expect(count, controls.join("\n")).toBeLessThanOrEqual(9);
    // Every control removed from first paint is one interaction away (PRD 7): the rail's
    // "Seasonal hours", beside the page, is how a one-schedule Manager learns they exist (PRD 19).
    // It took the place of the old layer's "Add seasonal hours…" button (#9944).
    await expect(rail(page).getByRole("link", { name: "Seasonal hours" })).toBeVisible();
  });

  test("PRD 21: Close… and Pause online booking are one interaction on a desktop", async ({
    mockedPage: page,
  }) => {
    await mockClosures(page, {});
    await calendarPaint(page);
    const counter = countInteractions(page);

    await counter.page.getByRole("button", { name: "Close…", exact: true }).click();
    await expect(page.getByRole("dialog", { name: /^Close / })).toBeVisible();
    expect(counter.count()).toBe(1);

    await page.keyboard.press("Escape");
    await counter.page.getByRole("button", { name: "Pause online booking" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(counter.count()).toBe(2); // one each
  });

  test("PRD 21: on a 375x812 phone Close… is one interaction and Pause online booking two", async ({
    mockedPage: page,
  }) => {
    await page.setViewportSize(PHONE);
    await mockClosures(page, {});
    await calendarPaint(page);
    const close = countInteractions(page);
    await close.page.getByRole("button", { name: "Close…", exact: true }).click();
    await expect(page.getByRole("dialog", { name: /^Close / })).toBeVisible();
    expect(close.count()).toBe(1);

    await page.keyboard.press("Escape");
    const pause = countInteractions(page);
    await pause.page.getByRole("button", { name: "More actions" }).click();
    await pause.page.getByRole("menuitem", { name: "Pause online booking" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(pause.count()).toBe(2);
  });
});

test.describe("The demo runs as written (PRD 23)", () => {
  test.beforeEach(async ({ mockedPage }) => {
    await pinToday(mockedPage);
  });

  test("onboarding's week is the first thing Regular hours shows; seasonal hours and special dates are one press away", async ({
    mockedPage: page,
  }) => {
    test.slow();
    await mockEmptyVenue(page, { derive: true });
    await mockNoopPreview(page);
    await page.goto("availability/hours");
    await setUniformBistroWeek(page); // Lunch and Dinner Mon–Fri through quick setup
    // First setup returns to the hub.
    await expect(page).toHaveURL(/\/availability$/);
    await firstPaint(page);

    // After: the same form onboarding had, filled with the saved week and the guest strip.
    const panel = weekPanel(page);
    await expect(panel.getByRole("button", { name: /^Lunch ?, 11:30 AM/ })).toBeVisible();
    await expect(panel.getByRole("button", { name: /^Dinner ?, 5:00 PM/ })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Guest preview" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // First paint meets criterion 15.
    const { count, controls } = await countFirstPaintControls(page, panel);
    expect(count, controls.join("\n")).toBeLessThanOrEqual(9);

    // Special dates: one interaction away through the rail, and one back to the same form.
    const down = countInteractions(page);
    await rail(down.page).getByRole("link", { name: "Special dates" }).click();
    expect(down.count()).toBe(1);
    await expect(page.getByRole("heading", { level: 1, name: "Special dates" })).toBeVisible();
    await rail(page).getByRole("link", { name: "Regular hours" }).click();
    await expect(panel.locator('button[id$="-line-header"]')).toHaveCount(2);

    // Seasonal hours: one interaction to its page, whose Add opens the editor; then back to the
    // same form.
    const schedules = countInteractions(page);
    await rail(schedules.page).getByRole("link", { name: "Seasonal hours" }).click();
    expect(schedules.count()).toBe(1);
    await expect(page.getByRole("heading", { level: 1, name: "Seasonal hours" })).toBeVisible();
    await page.getByRole("button", { name: "Add seasonal hours" }).click();
    await expect(page.getByRole("textbox", { name: /Seasonal hours name/ })).toBeVisible();
    await rail(page).getByRole("link", { name: "Regular hours" }).click();
    // The first service's line is open on arrival.
    await expect(panel.getByRole("textbox", { name: "Service name" }).first()).toHaveValue("Lunch");
  });
});

test.describe("The demo runs as written (PRD 9)", () => {
  test.beforeEach(async ({ mockedPage }) => {
    await pinToday(mockedPage);
  });

  test("the hub fills in as the Manager sets up: a two-service varied week, then one section blocked for one date", async ({
    mockedPage: page,
  }) => {
    test.slow();
    const sections = await mockBarSection(page, { present: false });
    const venue = await mockEmptyVenue(page, { derive: true });
    await withoutBookingRules(page);

    // The hub sends a Manager of an empty venue on to first setup at Regular hours.
    await page.goto("availability");
    await expect(page).toHaveURL(/\/availability\/hours$/);
    await expect(page.getByRole("heading", { name: "Set your regular hours" })).toBeVisible();
    await setTwoServiceVariedWeek(page);
    await page.getByRole("button", { name: "Save and open bookings" }).click();
    await expect.poll(() => venue.savedBody()).not.toBeNull();

    // First setup returns to the hub (availability-hub E4.4); its row 1 opens the week again.
    await page.getByTestId("hub-row-1").getByRole("link", { name: "Edit Regular hours" }).click();
    // The guest-view strip shows the result of the week just set (a closed row until asked).
    await weekPanel(page).getByRole("button", { name: "Guest preview" }).click();
    const strip = page.getByRole("complementary", { name: "Guest preview" });
    await expect(strip).toBeVisible();
    await expect(strip).toContainText("Lunch");
    await expect(strip).toContainText("Dinner");

    // The hub's Regular hours row updates without leaving the app.
    const hub = await openHubWithConfig(page);
    await expect(hub.regularHours).toContainText("Lunch");
    await expect(hub.regularHours).toContainText("Dinner");

    // Add one section, and block it for one date: the hub hosts its Close from the address.
    await mockMainFloorPlan(page);
    sections.add();
    const closures = await mockClosures(page, { config: hub.served });
    const closeDay = nextMonthDay(24);
    await page.goto("availability?close=section:sec-bar");
    const dialog = page.getByRole("dialog", { name: /^Close / });
    await expect(dialog.getByText(/^One section: /)).toBeVisible();
    await dialog.getByRole("combobox", { name: "Date", exact: true }).press("ArrowDown");
    await page.getByRole("button", { name: "Next month" }).click();
    await pickerDay(page, closeDay).click();
    await dialog.getByTestId("close-primary").click();
    await expect.poll(() => closures.saved()).not.toBeNull();

    // Special dates, through the rail, names the section, not a table list.
    await page.goto("availability");
    await rail(page).getByRole("link", { name: "Special dates" }).click();
    await expect(page).toHaveURL(/\/availability\/special-dates/);
    await expect(page.getByRole("main")).toContainText("Bar");
  });
});
