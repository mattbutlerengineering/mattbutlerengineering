import type { Locator, Page } from "@playwright/test";
import enUS from "../src/i18n/catalogs/en-US.json" with { type: "json" };
import esMX from "../src/i18n/catalogs/es-MX.json" with { type: "json" };
import frCA from "../src/i18n/catalogs/fr-CA.json" with { type: "json" };
import { test, expect } from "./fixtures.js";

/**
 * Chat beside the onboarding form (#9474). `POST /api/gen/onboarding` is mocked with the
 * server's NDJSON contract, so these specs need no model: they prove the page turns typed
 * patches into filled fields, sends hand edits back as `draft`, and writes nothing before Launch.
 */

const SENTENCE = "60-seat bistro open 5 to 10, Tuesday to Sunday, in Lisbon";

interface OnboardingRequest {
  step: string;
  draft: Record<string, string>;
  messages: { role: string; content: string }[];
}

function ndjson(...lines: unknown[]): string {
  return lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
}

/** Answers each step with its patch and records every request body. */
async function mockOnboardingChat(page: Page): Promise<OnboardingRequest[]> {
  const requests: OnboardingRequest[] = [];
  await page.route("**/api/gen/onboarding", async (route) => {
    const body = route.request().postDataJSON() as OnboardingRequest;
    requests.push(body);
    const patch =
      body.step === "locationTime"
        ? { ianaTimezone: "Europe/Lisbon", currencyCode: "EUR" }
        : { defaultReservationDuration: "90", maxPartySize: "12", advanceBookingDays: "60" };
    await route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body: ndjson(
        { type: "text", content: "Got it." },
        { type: "onboarding_patch", patch: { step: body.step, data: patch } }
      ),
    });
  });
  return requests;
}

async function startOnboarding(page: Page) {
  await page.goto("onboarding");
  await page.getByLabel("Venue Name").fill("Bistro Lisboa");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("group", { name: "Chat" })).toBeVisible();
}

async function tellTheChat(page: Page, text: string) {
  await page.getByRole("textbox", { name: /message|chat/i }).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}

test.describe("Onboarding chat", () => {
  test("one sentence fills the location and settings steps", async ({ mockedPage: page }) => {
    const requests = await mockOnboardingChat(page);
    // Launch is the one save: nothing may create the venue while the chat fills the forms.
    const venueCreates: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/api\/v1\/venues(\?|$)/.test(request.url())) {
        venueCreates.push(request.url());
      }
    });
    await startOnboarding(page);

    await tellTheChat(page, SENTENCE);
    await expect(page.getByRole("combobox", { name: /Time zone/ })).toHaveValue(/Lisbon/);
    // Exact: the live region's "Time zone and currency filled from chat" would match a substring.
    await expect(page.getByText("Filled from chat", { exact: true })).toHaveCount(2);
    await expect(page.getByRole("list", { name: "Filled in" }).getByRole("listitem")).toHaveText([
      "Time zone: Lisbon",
      "Currency: EUR",
    ]);
    // The chat panel keeps its own status region ("Reply ready"), so pick the page's sentence.
    await expect(
      page.getByRole("status").filter({ hasText: "Time zone and currency filled from chat" })
    ).toHaveText("Time zone and currency filled from chat");
    expect(requests[0]?.step).toBe("locationTime");
    expect(requests[0]?.messages).toEqual([{ role: "user", content: SENTENCE }]);

    await page.getByRole("button", { name: "Next" }).click();
    // Hours have their own chat now; exact names keep the presets apart from
    // the starter prompt "Dinner Tuesday to Saturday, 5 to 10:30".
    await expect(page.getByRole("group", { name: "Chat" })).toBeVisible();
    await page.getByRole("button", { name: "Dinner", exact: true }).click();
    await page.getByRole("button", { name: "Weekdays", exact: true }).click();
    await page.getByRole("button", { name: "Next" }).click();

    await expect(page.getByRole("group", { name: "Chat" })).toBeVisible();
    await tellTheChat(page, SENTENCE);
    await expect(page.getByRole("spinbutton", { name: /^Largest party/ })).toHaveValue("12");
    await expect(
      page.getByRole("spinbutton", { name: /^How far ahead guests can book/ })
    ).toHaveValue("60");
    expect(requests[1]?.step).toBe("settings");
    // A fresh conversation per step: nothing from the location step rides along.
    expect(requests[1]?.messages).toHaveLength(1);

    expect(venueCreates).toEqual([]);
  });

  test("a hand edit reaches the chat on its next turn", async ({ mockedPage: page }) => {
    const requests = await mockOnboardingChat(page);
    await startOnboarding(page);

    await page.getByRole("combobox", { name: /Time zone/ }).fill("America/New_York");
    await page.getByRole("option", { name: "Eastern Time (America/New_York)" }).click();
    await tellTheChat(page, "and we take cards");

    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0]?.draft.ianaTimezone).toBe("America/New_York");
  });

  test("the cost ceiling steps the chat aside and the form carries on", async ({
    mockedPage: page,
  }) => {
    await page.route("**/api/gen/onboarding", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/x-ndjson",
        body: ndjson({ type: "onboarding_ceiling", fallback: "form", ceilingUsd: 0.05 }),
      })
    );
    await startOnboarding(page);

    await tellTheChat(page, SENTENCE);

    await expect(page.getByText("Let's finish this step with the form.").first()).toBeVisible();
    await expect(page.getByRole("group", { name: "Chat" })).toHaveCount(0);
    await page.getByRole("combobox", { name: /Time zone/ }).fill("Europe/Lisbon");
    await page.getByRole("option", { name: "Western European (Europe/Lisbon)" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("button", { name: "Dinner", exact: true })).toBeVisible();
  });

  test("on a phone, what the chat filled and the next action are in view (#13968)", async ({
    mockedPage: page,
  }) => {
    await mockOnboardingChat(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await startOnboarding(page);

    await tellTheChat(page, SENTENCE);

    const list = page.getByRole("list", { name: "Filled in" });
    await expect(list).toBeInViewport({ ratio: 0.95 });
    await expect(
      page.getByRole("button", { name: "Review the fields filled from chat" })
    ).toBeInViewport({ ratio: 0.95 });
  });

  test("on a phone the chat leads, the form sits directly below, and nothing overflows", async ({
    mockedPage: page,
  }) => {
    await mockOnboardingChat(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await startOnboarding(page);

    const chat = await page.getByRole("group", { name: "Chat" }).boundingBox();
    const form = await page.getByRole("combobox", { name: /Time zone/ }).boundingBox();
    expect(chat).not.toBeNull();
    expect(form).not.toBeNull();
    expect(chat!.y).toBeLessThan(form!.y);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

const CATALOGS = { "en-US": enUS, "es-MX": esMX, "fr-CA": frCA } as const;
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;

/** The message log: the first group in the setup assistant (its suggestions nest inside it). */
function messageLog(page: Page, region: string): Locator {
  return page.getByRole("region", { name: region }).getByRole("group").first();
}

/** Pixels of the log's content that are out of view. */
function hiddenHeight(log: Locator): Promise<number> {
  return log.evaluate((el) => el.scrollHeight - el.clientHeight);
}

test.describe("Onboarding chat fits its content (#13967)", () => {
  // A zone the form offers, so the location step is prefilled and Next passes without typing.
  test.use({ timezoneId: "America/New_York" });

  for (const [locale, catalog] of Object.entries(CATALOGS)) {
    test(`${locale}: the empty chat shows its welcome and suggestion on steps 2 to 5`, async ({
      mockedPage: page,
    }) => {
      await page.addInitScript(
        (tag) => localStorage.setItem("mbe-hospitality-locale", tag),
        locale
      );
      await page.goto("onboarding");
      const { onboarding, availability } = catalog;
      // "Next: {{step}}", in this locale.
      const next = page.getByRole("button", {
        name: new RegExp(`^${onboarding.actions.nextTo.replace("{{step}}", "")}`),
      });
      await page.getByLabel(onboarding.basicInfo.nameLabel).fill("Bistro Lisboa");
      await next.click();

      for (const step of ["locationTime", "hours", "settings", "floorPlan"] as const) {
        const log = messageLog(page, onboarding.chat.region);
        await expect(log).toContainText(onboarding.chat.suggestion[step]);
        for (const viewport of VIEWPORTS) {
          await page.setViewportSize(viewport);
          const where = `${locale} ${step} @ ${viewport.width}x${viewport.height}`;
          await expect.poll(() => hiddenHeight(log), { message: where }).toBeLessThanOrEqual(0);
          const pageOverflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth
          );
          expect(pageOverflow, where).toBeLessThanOrEqual(0);
        }
        if (step === "hours") {
          const { presets, shortcuts } = availability.quickSetup;
          await page.getByRole("button", { name: presets.dinner, exact: true }).click();
          await page.getByRole("button", { name: shortcuts.weekdays, exact: true }).click();
        }
        if (step !== "floorPlan") await next.click();
      }
    });
  }

  async function replyWith(page: Page, content: string): Promise<Locator> {
    await page.route("**/api/gen/onboarding", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/x-ndjson",
        body: ndjson({ type: "text", content }),
      })
    );
    await startOnboarding(page);
    await tellTheChat(page, SENTENCE);
    const log = messageLog(page, enUS.onboarding.chat.region);
    await expect(log).toContainText("That is everything.");
    return log;
  }

  test("a three-sentence reply is fully visible on a desktop", async ({ mockedPage: page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const log = await replyWith(
      page,
      "I set the time zone to Lisbon and the currency to euros. Check both fields beside this chat, and change either one by hand if I got it wrong. That is everything."
    );
    await expect.poll(() => hiddenHeight(log)).toBeLessThanOrEqual(0);
  });

  for (const viewport of VIEWPORTS) {
    test(`a longer reply scrolls inside the panel with a cue at ${viewport.width}px`, async ({
      mockedPage: page,
    }) => {
      await page.setViewportSize(viewport);
      const paragraph =
        "I set the time zone to Lisbon and the currency to euros, and both fields are marked.";
      const log = await replyWith(
        page,
        `${Array.from({ length: 30 }, () => paragraph).join("\n\n")}\n\nThat is everything.`
      );
      // A long reply arrives folded; unfolding it is what outgrows the panel.
      await page.getByRole("button", { name: "Show more" }).click();
      await expect.poll(() => hiddenHeight(log)).toBeGreaterThan(0);

      const fade = (edge: "::before" | "::after") =>
        log.evaluate(
          (el, pseudo) => getComputedStyle(el.parentElement!, pseudo).backgroundImage,
          edge
        );
      await log.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
      await expect.poll(() => fade("::before")).toContain("gradient");
      await log.evaluate((el) => el.scrollTo({ top: 0 }));
      await expect.poll(() => fade("::after")).toContain("gradient");
      await expect.poll(() => fade("::before")).toBe("none");

      const region = page.getByRole("region", { name: enUS.onboarding.chat.region });
      const composer = page.getByRole("textbox", { name: /message|chat/i });
      await composer.scrollIntoViewIfNeeded();
      // Not 1: scrolling to a fractional offset can leave a sliver of a pixel outside.
      await expect(composer).toBeInViewport({ ratio: 0.95 });
      const [regionBox, composerBox] = [await region.boundingBox(), await composer.boundingBox()];
      expect(composerBox!.y + composerBox!.height).toBeLessThanOrEqual(
        regionBox!.y + regionBox!.height
      );
      expect(regionBox!.height).toBeLessThanOrEqual(viewport.height);
    });
  }
});
