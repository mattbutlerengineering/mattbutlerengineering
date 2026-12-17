import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";

/**
 * The global chat opens the real form, prefilled (#12620). `POST /api/gen/agent` is mocked with
 * the `navigation` event `offer_form` produces; a tap moves to the form's route, the dialog opens
 * and applies the patch through its own adapter. Nothing is saved: the chat never writes.
 */

const AGENT = "**/api/gen/agent";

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
    await offerForm(
      page,
      {
        id: "newReservation",
        data: { guestName: "Lee", partySize: "4", date: "2026-12-18", startTime: "19:00" },
      },
      "Open new reservation, prefilled",
      "reservations"
    );
    await askInDockedChat(page, "timeline", "book Lee for 4 at 7 tomorrow");

    await page.getByRole("button", { name: "Open new reservation, prefilled" }).click();

    const dialog = page.getByRole("dialog", { name: /new reservation/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Guest Name")).toHaveValue("Lee");
    await expect(dialog.getByLabel("Date", { exact: true })).toHaveValue("2026-12-18");
    await expect(dialog.getByLabel("Start Time")).toHaveValue("19:00");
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
