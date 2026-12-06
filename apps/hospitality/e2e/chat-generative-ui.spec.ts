import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";

/**
 * Generative-UI cards in the /chat page (#11094). `POST /api/gen/agent` is mocked with the
 * server's NDJSON contract (`action_request` with `fields`, `resource_card`, `tool_status`; see
 * services/agent/src/routes/gen-runner.ts), so no model is called. The flow proves: the agent
 * proposes a write as an editable ProposalCard, an edit rides the confirm request, and the
 * saved write shows as a read-only ResourceCard. Nothing is written by the chat until Confirm.
 */

const TOOL = "add_guest";
const PROPOSAL_TITLE = "Add a guest"; // chat.actions.add_guest in the en-US catalog
const ACTION_ID = "call_e2e_add_guest";
const LOOKUP_CARD_TITLE = "Tonight at a glance";

interface AgentRequest {
  messages?: { role: string; content: string }[];
  actionConfirm?: { actionId: string; toolName: string; toolInput: Record<string, unknown> };
}

const PROPOSED_INPUT = { name: "Maria Garcia", phone: "555 0100", email: "maria@example.com" };

const PROPOSED_FIELDS = [
  { field: "name", kind: "text", label: "Name", value: PROPOSED_INPUT.name },
  { field: "phone", kind: "text", label: "Phone", value: PROPOSED_INPUT.phone },
  { field: "email", kind: "text", label: "Email", value: PROPOSED_INPUT.email },
];

function ndjson(...lines: unknown[]): string {
  return lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
}

/** Answers a message with a proposal and a lookup card; answers the confirm with a saved write. */
async function mockAgent(page: Page): Promise<AgentRequest[]> {
  const requests: AgentRequest[] = [];
  await page.route("**/api/gen/agent", async (route) => {
    const body = route.request().postDataJSON() as AgentRequest;
    requests.push(body);
    const confirmed = body.actionConfirm;
    await route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body: confirmed
        ? ndjson(
            { type: "tool_status", tool: TOOL, status: "running" },
            { type: "tool_status", tool: TOOL, status: "complete" },
            { type: "text", content: "Maria is in the guest book." }
          )
        : ndjson(
            { type: "tool_status", tool: "get_venue_settings", status: "running" },
            { type: "tool_status", tool: "get_venue_settings", status: "complete" },
            { type: "text", content: "Here is what I would add." },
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
              toolName: TOOL,
              toolInput: PROPOSED_INPUT,
              fields: PROPOSED_FIELDS,
            }
          ),
    });
  });
  return requests;
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Mutating requests to the REST API (`/api/v1/`) from now on: the chat must make none. Attach it
 * after the page has booted, so boot-time POSTs (token refresh, analytics) are not counted.
 */
function recordApiWrites(page: Page): string[] {
  const writes: string[] = [];
  page.context().on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (!MUTATING.has(request.method()) || !pathname.includes("/api/v1/")) return;
    writes.push(`${request.method()} ${pathname}`);
  });
  return writes;
}

const proposalCard = (page: Page) => page.getByRole("region", { name: PROPOSAL_TITLE });

async function startChat(page: Page) {
  await page.goto("chat");
  await expect(page.getByRole("log")).toBeVisible();
}

async function tellTheChat(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Chat input", exact: true }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

const horizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("Chat generative-UI cards", () => {
  test("propose, edit, confirm: the proposal becomes a saved resource card", async ({
    mockedPage: page,
  }) => {
    const requests = await mockAgent(page);
    await startChat(page);
    const apiWrites = recordApiWrites(page);

    await tellTheChat(page, "Add Maria Garcia to the guest book");

    // Propose: an editable card with the agent's values, and a read-only lookup card beside it.
    const proposal = proposalCard(page);
    await expect(proposal).toHaveCount(1);
    await expect(proposal.getByRole("textbox", { name: "Phone" })).toHaveValue(
      PROPOSED_INPUT.phone
    );
    await expect(page.getByRole("region", { name: LOOKUP_CARD_TITLE })).toBeVisible();

    // Edit: a change on the card is what the confirm request carries, not the agent's value.
    await proposal.getByRole("textbox", { name: "Phone" }).fill("555 0142");
    await proposal.getByRole("button", { name: "Confirm action" }).click();

    // Confirm: the request names the proposed action and carries the edited input.
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1]?.actionConfirm).toMatchObject({
      actionId: ACTION_ID,
      toolName: TOOL,
      toolInput: { name: PROPOSED_INPUT.name, phone: "555 0142", email: PROPOSED_INPUT.email },
    });

    // Saved: the same title is now a read-only card showing the edited value, with no inputs.
    // `proposalCard` is a lazy locator: it re-resolves on every assertion, so once the proposal
    // unmounts it finds the saved card that replaced it. A count of 1 would also be true of the
    // old proposal, so the assertions below (no Confirm, no inputs, edited value) carry the proof.
    const saved = proposalCard(page);
    await expect(saved.getByRole("button", { name: "Confirm action" })).toHaveCount(0);
    await expect(saved.getByRole("textbox")).toHaveCount(0);
    await expect(saved.getByText("555 0142", { exact: true })).toBeVisible();
    await expect(saved.getByText(PROPOSED_INPUT.name, { exact: true })).toBeVisible();
    // The card survives the reply: the chat page does not navigate away from it (#11050).
    await expect(page).toHaveURL(/\/chat$/);

    // The chat itself writes nothing: the confirm goes through the agent stream only.
    expect(apiWrites).toEqual([]);
  });

  test("cancelling a proposal sends no confirm and leaves no saved card", async ({
    mockedPage: page,
  }) => {
    const requests = await mockAgent(page);
    await startChat(page);

    await tellTheChat(page, "Add Maria Garcia to the guest book");
    const proposal = proposalCard(page);
    await expect(proposal).toHaveCount(1);
    await proposal.getByRole("button", { name: "Cancel action" }).click();

    await expect(proposalCard(page)).toHaveCount(0);
    expect(requests.filter((request) => request.actionConfirm)).toEqual([]);
  });

  test("on a phone the proposal and the saved card fit the width", async ({ mockedPage: page }) => {
    await mockAgent(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await startChat(page);

    await tellTheChat(page, "Add Maria Garcia to the guest book");
    const proposal = proposalCard(page);
    await expect(proposal).toHaveCount(1);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    const box = await proposal.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);

    await proposal.getByRole("button", { name: "Confirm action" }).click();
    await expect(proposal.getByRole("textbox")).toHaveCount(0);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
});
