import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { localDay } from "./local-day.js";

/**
 * The global chat opens the real form, prefilled (#12620). `POST /api/gen/agent` is mocked with
 * the `navigation` event `offer_form` produces; a tap moves to the form's route, the dialog opens
 * and applies the patch through its own adapter. Nothing is saved: the chat never writes.
 */

const AGENT = "**/api/gen/agent";

/**
 * An open slot of the staff availability mock (api-mocks.ts `buildSlotsBody`): the form rejects the
 * whole patch for a time that is not open, and the mock's venue wall times do not move with the day.
 */
const OPEN_TIME = "18:15";

/** Tomorrow on the runner's local day, so the spec does not go stale as the calendar moves. */
function tomorrow(): string {
  return localDay(1);
}

function ndjson(...lines: unknown[]): string {
  return lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
}

async function offerForm(page: Page, form: unknown, label: string, destination: string) {
  await page.route(AGENT, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body: ndjson(
        { type: "text", content: "Review it in the form, then save." },
        { type: "navigation", page: destination, label, form }
      ),
    })
  );
}

async function askInDockedChat(page: Page, route: string, text: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(route);
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  const input = page.getByRole("dialog", { name: "Chat" }).getByRole("textbox", {
    name: "Chat input",
  });
  await input.fill(text);
  await input.press("Enter");
}

test.describe("Chat offers a prefilled form", () => {
  test("a booking: the button opens the new reservation dialog with the fields filled and marked", async ({
    mockedPage: page,
  }) => {
    const date = tomorrow();
    await offerForm(
      page,
      {
        id: "newReservation",
        data: { guestName: "Lee", partySize: "4", date, startTime: OPEN_TIME },
      },
      "Open new reservation, prefilled",
      "reservations"
    );
    await askInDockedChat(page, "timeline", "book Lee for 4 at 7 tomorrow");

    await page.getByRole("button", { name: "Open new reservation, prefilled" }).click();

    const dialog = page.getByRole("dialog", { name: /new reservation/i });
    await expect(dialog).toBeVisible();
    // `exact: true` on every field here, not just Date: once a field is marked filled, its
    // `FilledField` wrapper gets an aria-label of "<field>, filled from chat" (#12460), which
    // contains the field's own label as a substring. Playwright's default label match is
    // substring and case-insensitive, so a non-exact query resolves to both the wrapper and
    // the control — a strict-mode violation (run 50420548646, run 50415915278). Pinned by
    // FilledField.test.tsx.
    await expect(dialog.getByLabel("Guest Name", { exact: true })).toHaveValue("Lee");
    await expect(dialog.getByLabel("Date", { exact: true })).toHaveValue(date);
    await expect(dialog.getByLabel("Start Time", { exact: true })).toHaveValue(OPEN_TIME);
    await expect(dialog.getByRole("group", { name: /, filled from chat$/ })).not.toHaveCount(0);
    // The user saves in the form: the dialog is still open and nothing was posted.
    await expect(dialog.getByRole("button", { name: /book|save|create/i }).first()).toBeVisible();
  });

  test("a walk-in: the button opens the walk-in dialog with the party size filled and marked", async ({
    mockedPage: page,
  }) => {
    await offerForm(
      page,
      { id: "walkIn", data: { partySize: "6" } },
      "Open walk-in, prefilled",
      "timeline"
    );
    await askInDockedChat(page, "reservations", "seat a walk-in of 6");

    await page.getByRole("button", { name: "Open walk-in, prefilled" }).click();

    const dialog = page.getByRole("dialog", { name: /walk-in/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "6" })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("group", { name: "Party size, filled from chat" })).toBeVisible();
  });
});
