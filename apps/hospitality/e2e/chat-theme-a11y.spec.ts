import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { WCAG_A_AA_TAGS } from "./axe-tags.js";
import { test, expect } from "./fixtures.js";
import { localDay } from "./local-day.js";
import { pinClock } from "./helpers/pin-clock.js";

/**
 * Chat in light and dark with no serious or critical axe violation (#11645), on the full page and
 * in the drawer, with messages, a proposal card and the saved card on screen.
 * `POST /api/gen/agent` and its confirm endpoint are mocked; no model is called.
 */

const PROPOSAL_TITLE = "Book a reservation";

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

/** Markdown with a link, code and a list, so the reply's own text styles are scanned too. */
const REPLY = [
  "Here is the **booking** I would make. See the [timeline](/hospitality/timeline).",
  "",
  "- Table for `4`",
  "- Saturday evening",
].join("\n");

function ndjson(...lines: unknown[]): string {
  return lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
}

async function mockAgent(page: Page) {
  await page.route("**/api/gen/agent/confirm", (route) =>
    route.fulfill({ json: { summary: "Booked." } })
  );
  await page.route("**/api/gen/agent", (route) => {
    return route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body: ndjson(
        { type: "text", content: REPLY },
        {
          type: "action_request",
          actionId: "act-create-1",
          toolName: "create_reservation",
          toolInput: PROPOSED_INPUT,
          fields: PROPOSED_FIELDS,
        }
      ),
    });
  });
  // Direct confirm endpoint (#12940): ProposalCard confirm posts directly to `/api/gen/agent/confirm`.
  await page.route("**/api/gen/agent/confirm", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ summary: "Booked." }),
    })
  );
}

const SURFACES = {
  "chat page": async (page: Page) => {
    await page.goto("chat");
  },
  "chat drawer": async (page: Page) => {
    await page.goto("timeline");
    await page.getByRole("button", { name: "Chat panel", exact: true }).click();
    await expect(
      page
        .getByRole("complementary", { name: "Chat" })
        .or(page.getByRole("dialog", { name: "Chat" }))
    ).toBeVisible();
  },
};

/** Serious and critical violations only, shaped so a failure names the element and the reason. */
async function seriousViolations(page: Page) {
  // A scan mid-fade reads blended colours: let every finite animation end first.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    )
  );
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_A_AA_TAGS).analyze();
  return violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({
      id: violation.id,
      nodes: violation.nodes.map((node) => `${node.target.join(" ")}: ${node.failureSummary}`),
    }));
}

test.describe("Chat theme and accessibility", () => {
  for (const [surface, open] of Object.entries(SURFACES)) {
    for (const theme of ["light", "dark"] as const) {
      test(`the ${surface} has no serious axe violation in ${theme} mode`, async ({
        mockedPage: page,
      }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        // Stored before load, so the page paints in `theme` from the start.
        await page.addInitScript((t) => localStorage.setItem("mbe-theme-preference", t), theme);
        // The timeline behind the drawer scrolls to the current time. Its left edge must not cut
        // through a booking: axe leaves out clipped words, then reports the label (#14668).
        await pinClock(page, new Date(`${localDay()}T17:30:00`));
        await mockAgent(page);
        await open(page);
        await expect
          .poll(() => page.evaluate(() => document.documentElement.dataset["theme"]))
          .toBe(theme);

        const input = page.getByRole("textbox", { name: "Chat input" });
        await input.fill("Book Ines for 4 on Dec 12 at 7");
        await input.press("Enter");

        const card = page.getByRole("region", { name: PROPOSAL_TITLE });
        await expect(card.getByRole("button", { name: "Confirm action" })).toBeEnabled();
        await expect(page.getByRole("group", { name: "Chat" })).toContainText("Saturday evening");
        expect(await seriousViolations(page)).toEqual([]);

        await card.getByRole("button", { name: "Confirm action" }).click();
        await expect(page.getByRole("group", { name: "Chat" })).toContainText("Booked.");
        await expect(card.getByRole("textbox")).toHaveCount(0);
        expect(await seriousViolations(page)).toEqual([]);
      });
    }
  }
});
