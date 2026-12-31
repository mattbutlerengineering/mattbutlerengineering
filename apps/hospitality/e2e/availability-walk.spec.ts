import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { loadFixture } from "./api-mocks.js";
import { WCAG_A_AA_TAGS } from "./axe-tags.js";
import { mockClosures } from "./helpers/close-mock.js";
import { localDay } from "./local-day.js";

/**
 * The gate walkthrough (ADR-043, #10474): one request replayed through the eight gates. The page
 * opens on the gate that decided the outcome, steps with the arrow keys, links to the setting, and
 * works with no WebGL (there is no scene yet, so the flat list is the whole page).
 */

const venues = JSON.parse(loadFixture("venues-list")) as { data: Array<{ id: string }> };
const base = `**/api/v1/venues/${String(venues.data[0]?.id)}`;
const DATE = localDay(3);

const GATES = [
  "venue_gate",
  "booking_window",
  "resolve_day",
  "service_filter",
  "seating_times",
  "blocks",
  "guest_access",
  "capacity",
] as const;

/** 7:00 PM blocked at gate 6 by a closure of the tables; gates 7 and 8 never reached. */
function blockedWalk(date: string, time: string, partySize: number, channel: string) {
  return {
    request: { date, time, partySize, channel },
    outcome: "unavailable",
    code: "blocked",
    stoppedAt: 6,
    softLimits: [],
    serviceDate: date,
    minute: 1140,
    venueServiceId: "vs-dinner",
    steps: GATES.map((gate, i) => ({
      gate,
      index: i + 1,
      status: i < 5 ? "pass" : i === 5 ? "stop" : "not_reached",
      ...(i === 5 && { code: "blocked" }),
      facts:
        i === 5 ? { ruleId: "rule-1", targetKind: "tables", from: 1080, to: 1200 } : { channel },
    })),
  };
}

async function serveWalk(page: Page, status = 200): Promise<string[]> {
  await mockClosures(page);
  await page.route(`${base}/availability/trace?*`, (route) => {
    const url = new URL(route.request().url());
    const date = url.searchParams.get("date") ?? DATE;
    const partySize = Number(url.searchParams.get("partySize") ?? 2);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          serviceDate: date,
          partySize,
          channel: "online",
          basis: "current_rules",
          day: {
            serviceDate: date,
            scheduleId: "regular",
            services: [],
            closures: [],
            bookingOpen: { online: true, phone: true, waitlist: false },
            explanation: [],
          },
          times: [
            {
              serviceId: "vs-dinner",
              serviceName: "Dinner",
              minute: 1140,
              time: "19:00",
              startsAt: null,
              outcome: "bookable",
            },
          ],
        },
      }),
    });
  });
  const urls: string[] = [];
  await page.route(`${base}/availability/walk?*`, (route) => {
    const url = new URL(route.request().url());
    urls.push(url.toString());
    if (status !== 200) {
      return route.fulfill({
        status,
        contentType: "application/problem+json",
        body: JSON.stringify({ title: "Server Error", status, detail: "The walk failed." }),
      });
    }
    const q = url.searchParams;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: blockedWalk(
          q.get("date") ?? DATE,
          q.get("time") ?? "19:00",
          Number(q.get("partySize") ?? 2),
          q.get("channel") ?? "online"
        ),
      }),
    });
  });
  return urls;
}

const WALK = `availability/explain/walk?date=${DATE}&time=19:00&partySize=2&channel=online`;

test.describe("Gate walkthrough", () => {
  test("opens on the deciding gate, with the answer in one sentence and the setting to edit", async ({
    mockedPage,
  }) => {
    const urls = await serveWalk(mockedPage);
    await mockedPage.goto(WALK);

    await expect(mockedPage).toHaveURL(new RegExp(`/availability/explain\\?date=${DATE}`));
    await expect(
      mockedPage.getByRole("heading", { level: 1, name: "Explain this day" })
    ).toBeVisible();
    await expect(
      mockedPage.getByText(
        "7:00 PM for a party of 2 is not bookable. It stopped at Blocks: a closure covers this time."
      )
    ).toBeVisible();
    await expect(
      mockedPage.getByRole("heading", { level: 2, name: "Gate 6 of 8: Blocks" })
    ).toBeVisible();
    await expect(mockedPage.getByRole("link", { name: "Edit closures" })).toHaveAttribute(
      "href",
      /\/availability\/blocks$/
    );
    expect(urls.some((url) => url.includes(`date=${DATE}`) && url.includes("time=19%3A00"))).toBe(
      true
    );
  });

  test("steps through the gates with the arrow keys", async ({ mockedPage }) => {
    await serveWalk(mockedPage);
    await mockedPage.goto(WALK);
    await mockedPage.getByRole("button", { name: /Blocks/ }).focus();

    await mockedPage.keyboard.press("ArrowRight");
    await expect(mockedPage.getByRole("heading", { level: 2, name: /Gate 7 of 8/ })).toBeVisible();
    await expect(mockedPage.getByText("Not reached").first()).toBeVisible();
    await mockedPage.keyboard.press("Home");
    await expect(mockedPage.getByRole("heading", { level: 2, name: /Gate 1 of 8/ })).toBeVisible();
    await mockedPage.keyboard.press("End");
    await expect(mockedPage.getByRole("heading", { level: 2, name: /Gate 8 of 8/ })).toBeVisible();
  });

  test("a changed input rides in the address and asks again", async ({ mockedPage }) => {
    const urls = await serveWalk(mockedPage);
    await mockedPage.goto(WALK);
    await mockedPage.getByRole("radio", { name: "Phone" }).click();
    await expect(mockedPage).toHaveURL(/channel=phone/);
    await expect.poll(() => urls.some((url) => url.includes("channel=phone"))).toBe(true);
  });

  test("opens from a row of Explain this day, carrying that time", async ({ mockedPage }) => {
    await mockClosures(mockedPage);
    await mockedPage.route(`${base}/availability/trace?*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            serviceDate: DATE,
            partySize: 2,
            channel: "online",
            basis: "current_rules",
            day: {
              serviceDate: DATE,
              scheduleId: "regular",
              services: [],
              closures: [],
              bookingOpen: { online: true, phone: true, waitlist: false },
              explanation: [],
            },
            times: [
              {
                serviceId: "vs-dinner",
                serviceName: "Dinner",
                minute: 1140,
                time: "19:00",
                startsAt: null,
                outcome: "bookable",
              },
            ],
          },
        }),
      })
    );
    await serveWalk(mockedPage);
    await mockedPage.goto(`availability/explain?date=${DATE}`);
    await mockedPage.getByRole("button", { name: "Walk 7:00 PM through the gates" }).click();
    await expect(mockedPage).toHaveURL(new RegExp(`/availability/explain\\?date=${DATE}`));
    await expect(mockedPage).toHaveURL(/time=19:00/);
    await expect(mockedPage.getByRole("heading", { level: 2, name: /Gate 6 of 8/ })).toBeVisible();
  });

  test("says when a date has passed", async ({ mockedPage }) => {
    await serveWalk(mockedPage);
    await mockedPage.goto(`availability/explain/walk?date=${localDay(-2)}&time=19:00`);
    await expect(mockedPage.getByText(/This date has passed/)).toBeVisible();
  });

  test("says what failed and offers a retry", async ({ mockedPage }) => {
    await serveWalk(mockedPage, 500);
    await mockedPage.goto(WALK);
    await expect(mockedPage.getByText("Couldn't walk this request")).toBeVisible();
    await expect(mockedPage.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  test("has no axe violations and fits at desktop and phone widths", async ({ mockedPage }) => {
    await serveWalk(mockedPage);
    for (const width of [1280, 375]) {
      await mockedPage.setViewportSize({ width, height: 900 });
      await mockedPage.goto(WALK);
      await expect(
        mockedPage.getByRole("heading", { level: 2, name: /Gate 6 of 8/ })
      ).toBeVisible();
      const results = await new AxeBuilder({ page: mockedPage })
        .withTags(WCAG_A_AA_TAGS)
        .include("main")
        .analyze();
      expect(results.violations).toEqual([]);
      const overflow = await mockedPage.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflow).toBe(false);
    }
  });
});
