import type { Page, Route } from "@playwright/test";
import { loadFixture } from "./api-mocks.js";
import { test, expect } from "./fixtures.js";

/**
 * Floor plan edits by chat (#10620): ask, preview, approve or reject. `POST /api/gen/agent` is
 * mocked with a `floor_plan_proposal` stream line and the proposal endpoint is mocked too, so no
 * model is called and the reservation checks are the service's own tests' job.
 */

const PLAN_ID = "fp_e2e_001";
const UPDATED_AT = "2026-01-01T00:00:00.000Z";

interface FixtureTable {
  id: string;
  name: string;
  capacity: number;
  updatedAt: string;
}

const PROPOSAL = {
  proposalId: "prop_e2e_001",
  floorPlanId: PLAN_ID,
  rows: [
    { op: "update", tableId: "tbl_e2e_001", baseUpdatedAt: UPDATED_AT, seats: 2 },
    { op: "update", tableId: "tbl_e2e_002", baseUpdatedAt: UPDATED_AT, seats: 2 },
  ],
  blocked: [],
};

const BLOCKED = [
  {
    tableId: "tbl_e2e_002",
    tableName: "Table 2",
    reason: "seats_below_party",
    bookings: [
      {
        reservationId: "res_e2e_001",
        guestName: "Ines Alvarez",
        date: "2026-12-12",
        startTime: "2026-12-12T19:00:00.000Z",
        partySize: 5,
      },
    ],
  },
];

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

/** The plan as the server holds it; an apply changes it, so the refetch shows the new seats. */
async function mockPlan(page: Page, outcome: "applied" | "blocked") {
  const plan = (
    JSON.parse(loadFixture("floor-plans-list")) as { data: { tables: FixtureTable[] }[] }
  ).data[0]!;
  let tables = plan.tables;
  const applies: unknown[] = [];

  await page.route(new RegExp(`/api/v1/floor-plans/${PLAN_ID}$`), (route) =>
    json(route, 200, { data: { ...plan, tables } })
  );
  await page.route(`**/api/v1/floor-plans/${PLAN_ID}/proposal`, (route) => {
    applies.push(route.request().postDataJSON());
    if (outcome === "blocked") {
      return json(route, 409, {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "Nothing was saved.",
        code: "blocked",
        blocked: BLOCKED,
      });
    }
    tables = tables.map((table) => ({
      ...table,
      capacity: 2,
      updatedAt: "2026-01-02T00:00:00.000Z",
    }));
    return json(route, 200, { applied: tables, blocked: [] });
  });
  await page.route("**/api/gen/agent", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body:
        [
          { type: "floor_plan_proposal", proposal: PROPOSAL },
          { type: "text", content: "Here are the changes to review." },
        ]
          .map((line) => JSON.stringify(line))
          .join("\n") + "\n",
    })
  );
  return applies;
}

async function askForTwoTops(page: Page) {
  await page.goto(`availability/floor-plans/${PLAN_ID}`);
  await expect(page.getByRole("heading", { name: "Main Floor", level: 1 })).toBeVisible();
  // Chat lives on the main rail; the editor shows the Availability section rail.
  await page.getByRole("button", { name: "Main menu" }).click();
  await page.getByRole("button", { name: "Chat panel", exact: true }).click();
  const input = page.getByRole("textbox", { name: "Chat input" });
  await input.fill("make the patio tables 2-tops");
  await input.press("Enter");
  await expect(page.getByText("Here are the changes to review.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Chat" })).toBeHidden();
}

const panel = (page: Page) => page.getByRole("region", { name: "Proposed changes" });

test.describe("Floor plan edits by chat", () => {
  test("preview, then approve: the checked rows are sent and the panel closes", async ({
    mockedPage: page,
  }) => {
    const applies = await mockPlan(page, "applied");
    await askForTwoTops(page);

    await expect(panel(page).getByRole("checkbox", { name: /Change Table 1/ })).toBeChecked();
    await expect(panel(page).getByText(/Seats 6 → 2/)).toBeVisible();
    await expect(page.getByTestId("floor-ghost-change")).toHaveCount(2);
    // A preview saves nothing.
    expect(applies).toHaveLength(0);

    await panel(page).getByRole("button", { name: "Apply 2 changes" }).click();

    await expect(page.getByText("2 changes applied")).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByTestId(/^floor-ghost-/)).toHaveCount(0);
    expect(applies).toEqual([{ rows: PROPOSAL.rows }]);
  });

  test("reject: Discard closes the preview and writes nothing", async ({ mockedPage: page }) => {
    const applies = await mockPlan(page, "applied");
    await askForTwoTops(page);

    await panel(page).getByRole("button", { name: "Discard" }).click();

    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByTestId(/^floor-ghost-/)).toHaveCount(0);
    expect(applies).toHaveLength(0);
  });

  test("a blocked table disables Apply and says how to fix it", async ({ mockedPage: page }) => {
    const applies = await mockPlan(page, "blocked");
    await askForTwoTops(page);

    await panel(page).getByRole("button", { name: "Apply 2 changes" }).click();

    await expect(panel(page).getByText(/Table 2 not changed: 1 upcoming party/)).toBeVisible();
    await expect(panel(page).getByText(/Ines Alvarez, .*party of 5/)).not.toContainText("Invalid");
    await expect(panel(page).getByText(/Keep Table 2 at 5 seats or more/)).toBeVisible();
    await expect(panel(page).getByText("Fix the blocked table to apply.")).toBeVisible();
    await expect(panel(page).getByRole("button", { name: /^Apply/ })).toBeDisabled();
    expect(applies).toHaveLength(1);
  });
});
