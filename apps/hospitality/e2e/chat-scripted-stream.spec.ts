import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { loadRecording, routeChatStream } from "./fixtures/chat-stream/harness.js";

/**
 * Chat regression set (#11915): the shared scripted-stream fixture on the full-page chat.
 * Recordings live in `e2e/fixtures/chat-stream/recordings/`; no model is called.
 */

async function ask(page: Page) {
  await page.goto("chat");
  const input = page.getByRole("textbox", { name: "Chat input" });
  await input.fill("How is tonight?");
  await input.press("Enter");
}

test.describe("Chat scripted stream", () => {
  test("streams text", async ({ mockedPage: page }) => {
    await routeChatStream(page, [loadRecording("streaming-text")]);
    await ask(page);
    await expect(page.getByText("Tonight you have 42 covers booked.")).toBeVisible();
  });

  test("renders a form-fill tool result as a card", async ({ mockedPage: page }) => {
    await routeChatStream(page, [loadRecording("form-fill-result")]);
    await ask(page);
    const card = page.getByRole("region", { name: "Tonight's changes" });
    await expect(card.getByText("Ines Alvarez")).toBeVisible();
    await expect(card.getByRole("textbox")).toHaveCount(0);
  });

  test("shows an approval request", async ({ mockedPage: page }) => {
    await routeChatStream(page, [loadRecording("approval-request")]);
    await ask(page);
    // The confirm bar is the one alert that holds the button: scoped so a route announcer
    // or toast region cannot satisfy or break it (#11934).
    const bar = page
      .getByRole("alert")
      .filter({ has: page.getByRole("button", { name: "Confirm action" }) });
    await expect(bar.getByRole("button", { name: "Confirm action" })).toBeVisible();
  });

  test("keeps the reply after a tool error", async ({ mockedPage: page }) => {
    await routeChatStream(page, [loadRecording("tool-error")]);
    await ask(page);
    await expect(page.getByText("That did not go through.")).toBeVisible();
    await expect(page.getByRole("group", { name: "Chat" }).getByRole("alert")).toHaveCount(0);
  });

  test("shows Try again when the network drops", async ({ mockedPage: page }) => {
    await routeChatStream(page, [loadRecording("network-drop")]);
    await ask(page);
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("retries after a drop", async ({ mockedPage: page }) => {
    const bodies = await routeChatStream(page, [
      loadRecording("network-drop"),
      loadRecording("streaming-text"),
    ]);
    await ask(page);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Tonight you have 42 covers booked.")).toBeVisible();
    expect(bodies).toHaveLength(2);
  });

  test("shows hospitality welcome lockup above suggestions with matching chat icons", async ({
    mockedPage: page,
  }) => {
    await page.goto("chat");
    await expect(page.getByText("How can I help tonight?")).toBeVisible();
    await expect(
      page.getByText(/reservations, tables, the floor, hours, or guests/i)
    ).toBeVisible();
    await expect(page.getByRole("group", { name: "Ways to start" })).toBeVisible();
    // PageHeader + ChatPanel header both render the matching ADR-071 chat sticker
    // (mobileChatTrigger inside <main> is CSS-hidden at desktop width).
    await expect(
      page.getByRole("main").getByTestId("resource-sticker-chat").filter({ visible: true })
    ).toHaveCount(2);
  });
});
