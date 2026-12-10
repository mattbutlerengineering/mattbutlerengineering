import type { Page, Request } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { localDay } from "./local-day.js";
import {
  FORMS,
  chatRegion,
  chatSummary,
  chatToggle,
  type FormUnderTest,
} from "./form-chat-forms.js";

/**
 * chat-fills-forms M3, cross-form safety. For each form one mocked chat turn proves
 * what the PRD promises: the chat never writes (the only non-GET request is the single
 * `POST /api/gen/form-fill`), a rejected patch is shown and not applied, and the form's own save
 * is the only other write. `POST /api/gen/form-fill` is mocked with the server's NDJSON
 * contract, so no model is called. The signed-out 401 is a server test (`gen-form-fill.test.ts`)
 * and the signed-out toggle a unit test.
 */

const FORM_FILL = "**/api/gen/form-fill";
const FORM_FILL_WRITE = "POST /api/gen/form-fill";
const SETTLE_MS = 1000;
const PAST_DAY = "2020-01-01";

/** A patch the form accepts, and one its own rules refuse. */
// A function, so its dates are read when a test runs, not when the file is collected (local-day.ts).
const patches = (): Record<
  FormUnderTest["id"],
  { good: Record<string, string>; bad: Record<string, string> }
> => ({
  // #11055 dropped both forms' party-size cap of 8, so 12 is now accepted; 0 still isn't.
  newReservation: { good: { partySize: "5" }, bad: { partySize: "0" } },
  walkIn: { good: { partySize: "6" }, bad: { partySize: "0" } },
  editReservation: { good: { notes: "Nut allergy" }, bad: { partySize: "0" } },
  guest: { good: { phone: "555 0142" }, bad: { email: "not-an-email" } },
  bookingRules: { good: { noticeHours: "2" }, bad: { daysAhead: "900" } },
  regularHours: {
    good: { service: "Lunch", closes: "15:30" },
    bad: { service: "Lunch", lastSeating: "09:00" },
  },
  seasonalHours: {
    good: {
      name: "Summer patio",
      startsOn: localDay(30),
      endsOn: localDay(60),
      service: "Dinner",
      opens: "17:00",
      lastSeating: "21:00",
      closes: "23:00",
      days: "fri,sat",
    },
    bad: { name: "Summer patio", startsOn: localDay(60), endsOn: localDay(30) },
  },
  specialDates: {
    good: { dates: localDay(30), message: "Closed for a private event" },
    bad: { dates: PAST_DAY },
  },
  closeVenue: {
    good: { what: "venue", when: "date", date: localDay(30) },
    bad: { when: "date", date: PAST_DAY },
  },
});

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

/**
 * The POSTs that write nothing: the booking gate's check, the hours editors' draft preview, and the
 * closure impact and guest-notice reads.
 */
const READ_ONLY_POST =
  /^\/api\/v1\/venues\/[^/]+\/(availability\/(check|preview)|closures\/(impact|notice-preview))$/;

const isReadOnlyPost = (request: Request) =>
  request.method() === "POST" && READ_ONLY_POST.test(new URL(request.url()).pathname);

const describeWrite = (request: Request) =>
  `${request.method()} ${new URL(request.url()).pathname}`;

/**
 * Every request that is not a GET, on any URL, from now on, as "METHOD /path". Recorded on the
 * context so nothing outside `/api/` escapes. The read-only POSTs are left out.
 */
function recordWrites(page: Page): string[] {
  const writes: string[] = [];
  page.context().on("request", (request) => {
    if (request.method() === "GET" || isReadOnlyPost(request)) return;
    writes.push(describeWrite(request));
  });
  return writes;
}

async function tellTheChat(page: Page, text: string) {
  await chatRegion(page)
    .getByRole("textbox", { name: /message|chat/i })
    .fill(text);
  await chatRegion(page).getByRole("button", { name: "Send" }).click();
}

for (const form of FORMS) {
  test.describe(`Chat safety: ${form.name}`, () => {
    test(
      form.saveRequest
        ? "a turn makes one form-fill POST and no write; the form's own save is then the only other write"
        : "a turn makes one form-fill POST and no other write",
      async ({ mockedPage: page }) => {
        await mockFormFill(page, form.id, patches()[form.id].good);
        const surface = await form.open(page);
        const writes = recordWrites(page);

        await chatToggle(page).click();
        await tellTheChat(page, "fill it in");
        await expect(chatSummary(page)).toBeVisible();

        // Settled: the form-fill POST is the only write, and nothing else follows it.
        await expect.poll(() => writes.length, { timeout: SETTLE_MS }).toBe(1);
        expect(writes).toEqual([FORM_FILL_WRITE]);

        // The new-reservation form needs a guest and contact details before it will submit; its
        // save-only-on-Save property is the component test NewReservationDialog.chat.test.tsx.
        if (!form.saveRequest) return;
        const saved = page.waitForRequest(form.saveRequest);
        await form.save(surface).click();
        const saveWrite = describeWrite(await saved);
        await expect.poll(() => writes.length, { timeout: SETTLE_MS }).toBe(2);
        expect(writes).toEqual([FORM_FILL_WRITE, saveWrite]);
      }
    );

    test("a patch the form refuses is shown, not applied, and writes nothing", async ({
      mockedPage: page,
    }) => {
      await mockFormFill(page, form.id, patches()[form.id].bad);
      const surface = await form.open(page);
      const writes = recordWrites(page);
      const guarded = form.guarded(surface);

      await chatToggle(page).click();
      await tellTheChat(page, "something the form refuses");

      await expect(chatRegion(page).getByText(/so I left it as it was/)).toBeVisible();
      await expect(chatSummary(page)).toHaveCount(0);
      // Nothing the chat could have filled moved: the guarded field is still as it was.
      await guarded.check(guarded.locator);
      await expect.poll(() => writes.length, { timeout: SETTLE_MS }).toBe(1);
      expect(writes).toEqual([FORM_FILL_WRITE]);
    });
  });
}
