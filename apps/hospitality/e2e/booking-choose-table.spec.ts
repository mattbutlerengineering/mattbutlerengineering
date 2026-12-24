import { readFileSync } from "fs";
import { join } from "path";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { pickBookingDate } from "./booking-date.js";
import { localDay } from "./local-day.js";

// Choose Your Table [7/7]: the guest picks a table (or "Any table") on the time step, the hold
// carries it, and the confirmation finishes the booking. Spec-local mocks, registered after
// mockApi so they win (special-requests.spec.ts precedent). Matched on the public slug routes
// the widget calls; waiting is on UI state, never on a timer.

const VENUE_SLUG = "e2e-test-bistro";
const VENUE_NAME = "E2E Test Bistro";

const baseReservation = JSON.parse(
  readFileSync(join(import.meta.dirname, "fixtures", "reservations-list.json"), "utf-8")
).data[0] as Record<string, unknown>;

const placed = { width: 80, height: 80, shape: "square" };
const TABLES = [
  {
    id: "tbl_window",
    name: "Window 1",
    shapeMetadata: { ...placed, x: 120, y: 120 },
    capacity: 4,
    features: ["window"],
    available: true,
  },
  {
    id: "tbl_booth",
    name: "Booth 2",
    shapeMetadata: { ...placed, x: 320, y: 120 },
    capacity: 6,
    features: [],
    available: true,
  },
  {
    id: "tbl_taken",
    name: "Taken 3",
    shapeMetadata: { ...placed, x: 520, y: 120 },
    capacity: 4,
    features: [],
    available: false,
  },
];

interface Scenario {
  /** `enabled: false` is the venue toggle being off. */
  mapEnabled: boolean;
  /** The first hold for this table answers 409 (someone else took it). */
  loseRaceOn?: string;
}

interface Recorded {
  /** Body of every hold request the widget sent, in order. */
  holdBodies: Array<{ tableId?: string }>;
  /** Hold ids the widget confirmed, in order. */
  confirmedHoldIds: string[];
}

function ok(data: unknown): string {
  return JSON.stringify({ data });
}

async function mockChooseTable(page: Page, scenario: Scenario): Promise<Recorded> {
  const recorded: Recorded = { holdBodies: [], confirmedHoldIds: [] };
  let raceLost = false;

  await page.route("**/public/v1/venues/*/guests/recognize*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: ok({ recognized: false, firstName: null, visitCount: 0, hasPreferences: false }),
    })
  );
  await page.route("**/public/v1/venues/*/table-map*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: ok({ enabled: scenario.mapEnabled, tables: scenario.mapEnabled ? TABLES : [] }),
    })
  );
  await page.route("**/public/v1/venues/*/holds", (route) => {
    const body = (route.request().postDataJSON() ?? {}) as { tableId?: string };
    recorded.holdBodies.push(body);
    if (body.tableId && body.tableId === scenario.loseRaceOn && !raceLost) {
      raceLost = true;
      return route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "TABLE_UNAVAILABLE", message: "Table taken" } }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: ok({
        // The shared hold mock expires in the past, which resets the flow after confirmation.
        id: `hold_${body.tableId ?? "any"}`,
        venueId: "ven_e2e_001",
        tableId: body.tableId ?? "tbl_e2e_001",
        date: "2026-05-17",
        startTime: "2026-05-17T18:00:00.000Z",
        endTime: "2026-05-17T19:30:00.000Z",
        partySize: 2,
        sessionId: "sess_e2e_choose_table",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        createdAt: new Date().toISOString(),
      }),
    });
  });
  await page.route("**/public/v1/venues/*/holds/*/confirm", (route) => {
    const holdId = route.request().url().split("/holds/")[1]?.split("/")[0] ?? "";
    recorded.confirmedHoldIds.push(holdId);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: ok({ ...baseReservation, tableId: holdId.replace(/^hold_/, "") }),
    });
  });
  return recorded;
}

async function findTimes(page: Page): Promise<void> {
  await page.goto(`book/${VENUE_SLUG}`);
  await expect(page.getByRole("heading", { name: VENUE_NAME })).toBeVisible();
  await pickBookingDate(page, localDay(3));
  await page.getByRole("button", { name: "Find Available Times" }).click();
  await page.getByRole("option").first().click();
}

async function finishBooking(page: Page): Promise<void> {
  await page.getByLabel("Name").fill("Choose Table E2E Guest");
  await page.getByLabel("Email").fill("choose-table-e2e@example.com");
  await page.getByRole("button", { name: "Complete Reservation" }).click();
  await expect(page.getByText("Reservation Confirmed!")).toBeVisible();
}

test.describe("Booking widget: choose your table (#12507)", () => {
  test("picking a table sends its id on the hold and confirms that hold", async ({
    directEntryPage,
  }) => {
    const recorded = await mockChooseTable(directEntryPage, { mapEnabled: true });
    await findTimes(directEntryPage);

    await expect(directEntryPage.getByText("Choose your table")).toBeVisible();
    await expect(directEntryPage.getByRole("group", { name: "Floor plan canvas" })).toBeVisible();
    const tables = directEntryPage.getByRole("listbox", { name: "Available tables" });
    await expect(tables.getByRole("option")).toHaveCount(2);
    await expect(directEntryPage.getByRole("option", { name: /Taken 3/ })).toHaveCount(0);

    await tables.getByRole("option", { name: /Booth 2/ }).click();
    await directEntryPage.getByRole("button", { name: "Confirm this table" }).click();
    await finishBooking(directEntryPage);

    expect(recorded.holdBodies.at(-1)?.tableId).toBe("tbl_booth");
    expect(recorded.confirmedHoldIds).toEqual(["hold_tbl_booth"]);
  });

  test('"Any table" sends no tableId', async ({ directEntryPage }) => {
    const recorded = await mockChooseTable(directEntryPage, { mapEnabled: true });
    await findTimes(directEntryPage);

    await directEntryPage.getByRole("button", { name: /Any table/ }).click();
    await finishBooking(directEntryPage);

    expect(recorded.holdBodies).toHaveLength(1);
    expect(recorded.holdBodies[0]).not.toHaveProperty("tableId");
    expect(recorded.confirmedHoldIds).toEqual(["hold_any"]);
  });

  test("with the toggle off there is no table step", async ({ directEntryPage }) => {
    const recorded = await mockChooseTable(directEntryPage, { mapEnabled: false });
    await findTimes(directEntryPage);

    // The time option goes straight to the guest form.
    await expect(directEntryPage.getByLabel("Name")).toBeVisible();
    await expect(directEntryPage.getByText("Choose your table")).toHaveCount(0);
    await finishBooking(directEntryPage);

    expect(recorded.holdBodies[0]).not.toHaveProperty("tableId");
  });

  test("a lost race shows a message and the guest can pick another table", async ({
    directEntryPage,
  }) => {
    const recorded = await mockChooseTable(directEntryPage, {
      mapEnabled: true,
      loseRaceOn: "tbl_booth",
    });
    await findTimes(directEntryPage);

    await expect(directEntryPage.getByRole("group", { name: "Floor plan canvas" })).toBeVisible();
    const tables = directEntryPage.getByRole("listbox", { name: "Available tables" });
    await tables.getByRole("option", { name: /Booth 2/ }).click();
    await directEntryPage.getByRole("button", { name: "Confirm this table" }).click();
    await expect(directEntryPage.getByRole("alert")).toContainText("Someone just grabbed that one");

    await tables.getByRole("option", { name: /Window 1/ }).click();
    await directEntryPage.getByRole("button", { name: "Confirm this table" }).click();
    await finishBooking(directEntryPage);

    expect(recorded.holdBodies.map((body) => body.tableId)).toEqual(["tbl_booth", "tbl_window"]);
    expect(recorded.confirmedHoldIds).toEqual(["hold_tbl_window"]);
  });

  test("the listbox works from the keyboard alone", async ({ directEntryPage }) => {
    const recorded = await mockChooseTable(directEntryPage, { mapEnabled: true });
    await findTimes(directEntryPage);

    await expect(directEntryPage.getByRole("group", { name: "Floor plan canvas" })).toBeVisible();
    const tables = directEntryPage.getByRole("listbox", { name: "Available tables" });
    await tables.getByRole("option", { name: /Window 1/ }).focus();
    await directEntryPage.keyboard.press("ArrowDown");
    await expect(tables.getByRole("option", { name: /Booth 2/ })).toBeFocused();
    await directEntryPage.keyboard.press("Enter");
    await directEntryPage.getByRole("button", { name: "Confirm this table" }).click();
    await finishBooking(directEntryPage);

    expect(recorded.holdBodies.at(-1)?.tableId).toBe("tbl_booth");
  });
});
