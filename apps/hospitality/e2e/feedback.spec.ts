import { test, expect } from "./fixtures.js";

// The submit is mocked at the API boundary (`mockApi` in api-mocks.ts):
// nothing here can send a real Sentry event.
test.describe("In-app feedback", () => {
  test("a signed-in user sends feedback and sees the thanks message", async ({
    directEntryPage,
  }) => {
    let submitted: Record<string, unknown> | undefined;
    await directEntryPage.route("**/api/gen/feedback", async (route) => {
      submitted = route.request().postDataJSON() as Record<string, unknown>;
      await route.fallback();
    });

    await directEntryPage.goto("timeline");
    await directEntryPage.getByRole("button", { name: "Send feedback" }).click();

    const dialog = directEntryPage.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await dialog.getByRole("radio", { name: "Idea" }).click();
    await dialog.getByLabel(/Your message/).fill("Let me pin a table to a server.");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();

    await expect(dialog.getByText("Our team will read it.")).toBeVisible();
    expect(submitted).toMatchObject({
      type: "idea",
      message: "Let me pin a table to a server.",
      context: { app: "hospitality" },
    });

    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
  });

  test("a failed send keeps the draft and offers a retry", async ({ directEntryPage }) => {
    await directEntryPage.route("**/api/gen/feedback", (route) =>
      route.fulfill({
        status: 502,
        contentType: "application/problem+json",
        body: JSON.stringify({
          type: "about:blank",
          title: "Bad Gateway",
          status: 502,
          detail: "We couldn't send your feedback. Please try again.",
        }),
      })
    );

    await directEntryPage.goto("timeline");
    await directEntryPage.getByRole("button", { name: "Send feedback" }).click();
    const dialog = directEntryPage.getByRole("dialog");
    await dialog.getByLabel(/Your message/).fill("The seat button does nothing.");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();

    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.getByLabel(/Your message/)).toHaveValue("The seat button does nothing.");
    await expect(dialog.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  test("the control is hidden when the server reports feedback unavailable", async ({
    directEntryPage,
  }) => {
    await directEntryPage.route("**/api/gen/feedback/status", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: { available: false }, error: null }),
      })
    );

    // Wait for the probe to answer: before it does the control is also absent.
    const probed = directEntryPage.waitForResponse("**/api/gen/feedback/status");
    await directEntryPage.goto("timeline");
    await probed;
    await expect(directEntryPage.getByTestId("dashboard-layout")).toBeVisible();
    await expect(directEntryPage.getByRole("button", { name: "Send feedback" })).toHaveCount(0);
  });
});
