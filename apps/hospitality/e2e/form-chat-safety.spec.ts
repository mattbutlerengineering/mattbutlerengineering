import type { Page, Request } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { FORMS, chatRegion, chatToggle, type FormUnderTest } from "./form-chat-forms.js";

/**
 * chat-fills-forms M3, cross-form safety. For each of the four forms one mocked chat turn proves
 * what the PRD promises: the chat never writes (the only non-GET request is the single
 * `POST /api/gen/form-fill`), a rejected patch is shown and not applied, and the form's own save
 * is the only write. `POST /api/gen/form-fill` is mocked with the server's NDJSON contract, so no
 * model is called. The signed-out 401 is a server test (`gen-form-fill.test.ts`).
 */

const FORM_FILL = "**/api/gen/form-fill";

/** A patch the form accepts, and one its own rules refuse. */
const PATCHES: Record<
  FormUnderTest["id"],
  { good: Record<string, string>; bad: Record<string, string> }
> = {
  newReservation: { good: { partySize: "5" }, bad: { partySize: "12" } },
  walkIn: { good: { partySize: "6" }, bad: { partySize: "12" } },
  editReservation: { good: { notes: "Nut allergy" }, bad: { partySize: "0" } },
  guest: { good: { phone: "555 0142" }, bad: { email: "not-an-email" } },
};

function ndjson(...lines: unknown[]): string {
  return lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
}

async function mockFormFill(page: Page, form: FormUnderTest["id"], data: Record<string, string>) {
  await page.route(FORM_FILL, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body: ndjson(
        { type: "text", content: "Done." },
        { type: "form_patch", patch: { form, data } }
      ),
    })
  );
}

/** Every request that is not a GET, recorded from now on. */
function recordWrites(page: Page): Request[] {
  const writes: Request[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/api/")) writes.push(request);
  });
  return writes;
}

const isFormFill = (request: Request) => request.url().includes("/api/gen/form-fill");

async function tellTheChat(page: Page, text: string) {
  await chatRegion(page)
    .getByRole("textbox", { name: /message|chat/i })
    .fill(text);
  await chatRegion(page).getByRole("button", { name: "Send" }).click();
}

for (const form of FORMS) {
  test.describe(`Chat safety: ${form.name}`, () => {
    test("a turn makes one form-fill POST and no write; the form's own save is the only write", async ({
      mockedPage: page,
    }) => {
      await mockFormFill(page, form.id, PATCHES[form.id].good);
      const surface = await form.open(page);
      const writes = recordWrites(page);

      await chatToggle(page).click();
      await tellTheChat(page, "fill it in");
      await expect(chatRegion(page).getByText(/^Filled \d+ fields?$/)).toBeVisible();

      // The turn's only non-GET request is the one form-fill POST.
      expect(writes).toHaveLength(1);
      expect(isFormFill(writes[0]!)).toBe(true);
      expect(writes[0]!.method()).toBe("POST");

      // The new-reservation form needs a guest and contact details before it will submit; its
      // save-only-on-Save property is the component test NewReservationDialog.chat.test.tsx.
      if (form.id === "newReservation") return;
      await form.save(surface).click();
      await expect
        .poll(() => writes.filter((request) => !isFormFill(request)).length)
        .toBeGreaterThan(0);
    });

    test("a patch the form refuses is shown and not applied", async ({ mockedPage: page }) => {
      await mockFormFill(page, form.id, PATCHES[form.id].bad);
      await form.open(page);
      const writes = recordWrites(page);

      await chatToggle(page).click();
      await tellTheChat(page, "something the form refuses");

      await expect(chatRegion(page).getByText(/so I left it as it was/)).toBeVisible();
      await expect(chatRegion(page).getByText(/^Filled \d+ fields?$/)).toHaveCount(0);
      expect(writes.filter((request) => !isFormFill(request))).toEqual([]);
    });
  });
}

test.describe("Chat safety: signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("a signed-out visitor sees the sign-in screen and no Fill with chat button", async ({
    page,
  }) => {
    await page.goto("");
    await expect(page.getByTestId("login-prompt")).toBeVisible();
    await expect(chatToggle(page)).toHaveCount(0);
  });
});
