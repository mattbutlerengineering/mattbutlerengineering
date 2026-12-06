import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";

/**
 * Chat generative UI (#11016): propose, edit, confirm, card, on the full-page chat. The write tool
 * is `create_reservation` (its field descriptors are on main). `POST /api/gen/agent` is mocked
 * with the server's NDJSON contract: a turn answers with an `action_request` carrying field
 * descriptors; the confirm request (the body carries `actionConfirm`) answers with the tool's
 * `tool_status`, which is what the chat treats as the save. No model is called.
 */

const AGENT = "**/api/gen/agent";
const ACTION_ID = "act-create-1";
const PROPOSAL_TITLE = "Book a reservation";
const LOOKUP_CARD_TITLE = "Tonight at a glance";

const PROPOSED_INPUT = {
  guestName: "Ines Alvarez",
  date: "2026-12-12",
  startTime: "19:00",
  partySize: 4,
};

const PROPOSED_FIELDS = [
  { field: "guestName", kind: "text", label: "Guest", value: PROPOSED_INPUT.guestName },
  { field: "date", kind: "date", label: "Date", value: PROPOSED_INPUT.date },
  { field: "startTime", kind: "time", label: "Start", value: PROPOSED_INPUT.startTime },
  { field: "partySize", kind: "partySize", label: "Party size", value: PROPOSED_INPUT.partySize },
];

interface AgentBody {
  actionConfirm?: { actionId: string; toolName: string; toolInput: Record<string, unknown> };
}

function ndjson(...lines: unknown[]): string {
  return lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
}

/** Stateful: a plain turn proposes; a confirm saves or fails; every confirm body is recorded. */
async function mockAgent(page: Page, outcome: "saved" | "failed"): Promise<AgentBody[]> {
  const confirms: AgentBody[] = [];
  await page.route(AGENT, async (route) => {
    const body = route.request().postDataJSON() as AgentBody;
    if (!body.actionConfirm) {
      return route.fulfill({
        status: 200,
        contentType: "application/x-ndjson",
        body: ndjson(
          { type: "text", content: "Here is the booking I would make." },
          {
            type: "action_request",
            actionId: ACTION_ID,
            toolName: "create_reservation",
            toolInput: PROPOSED_INPUT,
            fields: PROPOSED_FIELDS,
          }
        ),
      });
    }
    confirms.push(body);
    return route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body: ndjson(
        { type: "tool_status", tool: "create_reservation", status: "running" },
        {
          type: "tool_status",
          tool: "create_reservation",
          status: "complete",
          ...(outcome === "failed" ? { failed: true } : {}),
        },
        { type: "text", content: outcome === "saved" ? "Booked." : "That did not go through." }
      ),
    });
  });
  return confirms;
}

async function askForTheBooking(page: Page) {
  await page.goto("chat");
  const input = page.getByRole("textbox", { name: "Chat input" });
  await input.fill("Book Ines for 4 on Dec 12 at 7");
  // Two "Send" buttons are on /chat; Enter submits from the chat box (ChatPanel onKeyDown).
  await input.press("Enter");
}

const proposalCard = (page: Page) => page.getByRole("region", { name: PROPOSAL_TITLE });

test.describe("Chat proposal card", () => {
  test("propose, edit, confirm: the saved card shows the edit with its sticker", async ({
    mockedPage: page,
  }) => {
    const confirms = await mockAgent(page, "saved");
    await askForTheBooking(page);

    const card = proposalCard(page);
    const guest = card.getByRole("textbox", { name: "Guest" });
    await expect(guest).toHaveValue("Ines Alvarez");
    await expect(card.getByRole("button", { name: "Confirm action" })).toBeVisible();

    await guest.fill("Ines Alvarez-Ruiz");
    await card.getByRole("button", { name: "Confirm action" }).click();

    // The confirm sent the edited value, not the model's.
    await expect.poll(() => confirms.length).toBe(1);
    expect(confirms[0]?.actionConfirm).toMatchObject({
      actionId: ACTION_ID,
      toolName: "create_reservation",
      toolInput: { guestName: "Ines Alvarez-Ruiz", partySize: 4 },
    });

    // The proposal is replaced by the read-only card: no inputs, the edited value, the sticker.
    const saved = page.getByRole("region", { name: PROPOSAL_TITLE });
    await expect(saved.getByText("Ines Alvarez-Ruiz")).toBeVisible();
    await expect(saved.getByRole("textbox")).toHaveCount(0);
    await expect(saved.getByRole("button", { name: "Confirm action" })).toHaveCount(0);
    await expect(saved.locator('svg[data-resource="reservation"]')).toBeVisible();
  });

  test("a failed write shows no saved card", async ({ mockedPage: page }) => {
    const confirms = await mockAgent(page, "failed");
    await askForTheBooking(page);

    const card = proposalCard(page);
    await card.getByRole("button", { name: "Confirm action" }).click();
    await expect.poll(() => confirms.length).toBe(1);

    // Still a proposal: editable, with the not-saved notice, and no read-only card beside it.
    await expect(card.getByText(/Couldn.t confirm the save/)).toBeVisible();
    await expect(card.getByRole("textbox", { name: "Guest" })).toBeVisible();
    await expect(proposalCard(page)).toHaveCount(1);
    await expect(page.getByText("Ines Alvarez", { exact: true })).toHaveCount(0);
  });

  test("cancelling a proposal sends no confirm and removes the card", async ({
    mockedPage: page,
  }) => {
    const confirms = await mockAgent(page, "saved");
    await askForTheBooking(page);

    const card = proposalCard(page);
    await expect(card).toHaveCount(1);
    await card.getByRole("button", { name: "Cancel action" }).click();

    await expect(proposalCard(page)).toHaveCount(0);
    expect(confirms).toEqual([]);
  });

  test("a lookup resource card renders beside the proposal", async ({ mockedPage: page }) => {
    await page.route(AGENT, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/x-ndjson",
        body: ndjson(
          { type: "tool_status", tool: "get_venue_settings", status: "running" },
          { type: "tool_status", tool: "get_venue_settings", status: "complete" },
          {
            type: "resource_card",
            cardId: "call_e2e_lookup",
            toolName: "get_venue_settings",
            title: LOOKUP_CARD_TITLE,
            fields: [{ field: "covers", kind: "number", label: "Covers", value: 42 }],
          },
          {
            type: "action_request",
            actionId: ACTION_ID,
            toolName: "create_reservation",
            toolInput: PROPOSED_INPUT,
            fields: PROPOSED_FIELDS,
          }
        ),
      })
    );
    await askForTheBooking(page);

    await expect(proposalCard(page)).toHaveCount(1);
    await expect(page.getByRole("region", { name: LOOKUP_CARD_TITLE })).toBeVisible();
  });

  test("confirming makes no REST write and the page stays on /chat", async ({
    mockedPage: page,
  }) => {
    const confirms = await mockAgent(page, "saved");
    await askForTheBooking(page);
    const card = proposalCard(page);
    await expect(card).toHaveCount(1);

    // Attached after boot so token refresh and analytics POSTs are not counted.
    const apiWrites: string[] = [];
    page.context().on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() !== "GET" && pathname.includes("/api/v1/")) {
        apiWrites.push(`${request.method()} ${pathname}`);
      }
    });

    await card.getByRole("button", { name: "Confirm action" }).click();
    await expect.poll(() => confirms.length).toBe(1);
    await expect(proposalCard(page).getByRole("textbox")).toHaveCount(0);

    // The confirm rides the agent stream only; the saved card survives (#11050).
    expect(apiWrites).toEqual([]);
    await expect(page).toHaveURL(/\/chat$/);
  });

  test("the proposal and the saved card do not overflow at 375px", async ({ mockedPage: page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await mockAgent(page, "saved");
    await askForTheBooking(page);

    const card = proposalCard(page);
    await expect(card).toBeVisible();
    const fits = async () => ({
      page: await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      ),
      card: await card.evaluate((el) => el.getBoundingClientRect().right - window.innerWidth),
    });
    expect((await fits()).page).toBeLessThanOrEqual(0);
    expect((await fits()).card).toBeLessThanOrEqual(0);

    await card.getByRole("button", { name: "Confirm action" }).click();
    await expect(card.getByRole("textbox")).toHaveCount(0);
    expect((await fits()).page).toBeLessThanOrEqual(0);
    expect((await fits()).card).toBeLessThanOrEqual(0);
  });
});
