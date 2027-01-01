import { test, expect } from "@playwright/test";
import { createLiveEventBus, mockApi, mockNightOfManage } from "./api-mocks.js";
import { atLocal } from "./local-day.js";

// Link Once Guest MCP [8/8] (#13696): a guest connects an AI assistant from the
// manage-reservation page, copies its one-time configuration, then revokes it.

const MANAGE_TOKEN = "e2e-guest-assistant-token";
const SECRET = `mbe_gat_${"e2e".padEnd(43, "x")}`;
const CREATED_AT = "2026-01-01T00:00:00.000Z";

test("guest connects, copies and revokes an AI assistant link", async ({ browser, baseURL }) => {
  // The guest has no session: a bare context, not the project's signed-in storage state.
  const context = await browser.newContext(baseURL ? { baseURL } : {});
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await context.newPage();
  await mockApi(page);
  await mockNightOfManage(page, createLiveEventBus(), {
    id: "res_e2e_001",
    startTime: atLocal("18:00:00.000"),
    endTime: atLocal("19:30:00.000"),
    partySize: 4,
    guestName: "Alice Johnson",
  });

  const calls: string[] = [];
  await page.route(/\/public\/manage\/[^/]+\/agent-tokens(\/[^/?]+)?$/, (route) => {
    const request = route.request();
    calls.push(request.method());
    if (request.method() === "DELETE") return route.fulfill({ status: 204 });
    if (request.method() === "GET") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: [] }) });
    }
    const body = request.postDataJSON() as { label: string };
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          id: "gat_e2e_001",
          venueId: "ven_e2e_001",
          guestId: "guest_e2e_001",
          prefix: SECRET.slice(0, 12),
          label: body.label,
          maxPartySize: 4,
          maxDepositCents: 0,
          shareDietary: false,
          allowCancel: false,
          expiresAt: null,
          revokedAt: null,
          lastUsedAt: null,
          createdAt: CREATED_AT,
          updatedAt: CREATED_AT,
          token: SECRET,
        },
      }),
    });
  });

  await page.clock.setFixedTime(new Date(atLocal("12:00:00.000")));
  await page.goto(`reservations/manage?token=${MANAGE_TOKEN}`);

  const card = page.getByTestId("guest-assistant-card");
  await card.getByRole("button", { name: "Connect your AI assistant" }).click();
  await expect(card.getByText("No AI assistants are connected yet.")).toBeVisible();
  await card.getByRole("button", { name: "Set up a connection" }).click();
  await card.getByLabel("Connection name").fill("Claude Desktop");
  await card.getByRole("button", { name: "Create connection" }).click();

  await expect(card.getByLabel("Access token")).toHaveValue(SECRET);
  await card.getByRole("button", { name: "Copy MCP config" }).click();
  await expect(card.getByText("MCP configuration copied")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(copied).mcpServers["mbe-guest"].headers.Authorization).toBe(`Bearer ${SECRET}`);

  await card.getByRole("button", { name: "Done" }).click();
  await expect(card.getByLabel("Access token")).toHaveCount(0);

  await card.getByRole("button", { name: "Revoke Claude Desktop" }).click();
  await page
    .getByRole("alertdialog", { name: "Revoke Claude Desktop?" })
    .getByRole("button", { name: "Revoke" })
    .click();
  await expect(card.getByText("Revoked Claude Desktop.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Revoke Claude Desktop" })).toHaveCount(0);
  expect(calls).toContain("POST");
  expect(calls).toContain("DELETE");

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
});
