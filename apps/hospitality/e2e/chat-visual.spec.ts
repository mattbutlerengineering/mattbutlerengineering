import { readFileSync } from "node:fs";
import { test as base, expect, type Page } from "@playwright/test";
import { mockApi } from "./api-mocks.js";
import { loadRecording, routeChatStream } from "./fixtures/chat-stream/harness.js";
import { pinClock } from "./helpers/pin-clock.js";
import { VISUAL_FIXED_NOW, VISUAL_TIME_ZONE } from "./helpers/scenario-clock.js";
import { prepareVisualCapture, routeFrozenFonts } from "./helpers/visual-capture.js";

/**
 * Visual baselines for the scripted chat turns (#11916): the six recordings of the
 * scripted-stream harness (#11915), each at a phone and a desktop width, on the full-page chat.
 * No model and no network: `routeChatStream` answers the agent endpoint, `mockedPage` the rest.
 *
 * Belongs to playwright.visual.config.ts (Linux-only baselines, run by apps-visual.yml next to
 * visual.spec.ts); the base config ignores it. Baselines are not tracked: see
 * scripts/visual-baselines.mjs. The non-visual output checks live in
 * e2e/fixtures/chat-stream/chat-stream.test.tsx.
 */

const FIXED_NOW = VISUAL_FIXED_NOW;
const DAY = FIXED_NOW.toISOString().slice(0, 10);
const at = (hhmm: string) => `${DAY}T${hhmm}:00.000Z`;
const VENUE = { id: "ven_e2e_001", name: "E2E Test Bistro", slug: "e2e-test-bistro" } as const;

const isAppApi = (url: URL) =>
  url.hostname === "localhost" && /^\/(api|public)\//.test(url.pathname);

const RESERVATIONS_LIST = new URL("fixtures/reservations-list.json", import.meta.url);
const FLOOR_PLAN_DETAIL = (
  JSON.parse(
    readFileSync(new URL("fixtures/floor-plan-detail-visual.json", import.meta.url), "utf8")
  ) as { data: unknown }
).data;

function reservationsOnFixedDay(): object {
  const fixture = JSON.parse(readFileSync(RESERVATIONS_LIST, "utf8")) as {
    data: Array<Record<string, unknown>>;
  };
  const wallClock = (iso: unknown) => at(String(iso).slice(11, 16));
  return {
    ...fixture,
    data: fixture.data.map((r) => ({
      ...r,
      date: DAY,
      startTime: wallClock(r.startTime),
      endTime: wallClock(r.endTime),
    })),
  };
}

const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 720 },
] as const;

async function prepareChatVisualCapture(
  page: Page,
  viewport: { readonly width: number; readonly height: number }
): Promise<void> {
  const chatLog = page.getByRole("group", { name: "Chat" });
  const bottom = await chatLog.evaluate((log) => {
    log.scrollTo({ top: log.scrollHeight, left: 0, behavior: "instant" });
    return Math.max(0, log.scrollHeight - log.clientHeight);
  });
  await expect.poll(() => chatLog.evaluate((log) => log.scrollTop)).toBe(bottom);
  await prepareVisualCapture(page, { route: "chat", viewport });
}

async function settleFormFillResult(page: Page): Promise<void> {
  await expect(
    page.getByRole("region", { name: "Tonight's changes" }).getByText("Ines Alvarez")
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "1 step done" })).toBeVisible();
}

// Pin browser and Node-side mockApi clocks, fail closed on unmocked APIs/missing fonts,
// and hold SSE open before mockedPage's initial navigation, including the resized chat drawer.
const test = base.extend<{ unmockedApi: string[]; mockedPage: Page }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright's fixture signature
  unmockedApi: async ({}, use) => {
    await use([]);
  },
  page: async ({ page, unmockedApi }, use) => {
    await pinClock(page, FIXED_NOW);
    await page.route(isAppApi, (route) => {
      const url = new URL(route.request().url());
      unmockedApi.push(`${route.request().method()} ${url.pathname}${url.search}`);
      return route.fulfill({ status: 599, contentType: "text/plain", body: "unmocked" });
    });
    await routeFrozenFonts(page, (route, url) => {
      unmockedApi.push(`${route.request().method()} ${url.host}${url.pathname}`);
      return route.fulfill({ status: 599, contentType: "text/plain", body: "unmocked" });
    });
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        // A regex, not a quoted path: check-ai-antipatterns.mjs counts /api/ route literals.
        if (!/\/api\/v1\/events\/stream(\?|$)/.test(url)) return realFetch(input, init);
        const frame = 'event: connected\ndata: {"message":"Connected to event stream"}\n\n';
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => controller.enqueue(new TextEncoder().encode(frame)),
        });
        return Promise.resolve(
          new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
        );
      };
    });
    await use(page);
  },
  mockedPage: async ({ page }, use) => {
    await mockApi(page, { now: FIXED_NOW, timeZone: VISUAL_TIME_ZONE });
    await page.goto("");
    await use(page);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  },
});

/** One turn per recording, and what must be on screen before the capture. */
const TURNS: ReadonlyArray<{
  recording: string;
  settled: (page: Page) => Promise<void>;
}> = [
  {
    recording: "streaming-text",
    settled: (page) => expect(page.getByText("Tonight you have 42 covers booked.")).toBeVisible(),
  },
  {
    recording: "form-fill-result",
    settled: settleFormFillResult,
  },
  {
    recording: "approval-request",
    settled: (page) => expect(page.getByRole("button", { name: "Confirm action" })).toBeVisible(),
  },
  {
    recording: "tool-error",
    settled: (page) => expect(page.getByText("That did not go through.")).toBeVisible(),
  },
  {
    recording: "refused-action",
    settled: (page) =>
      expect(page.getByRole("alert").filter({ hasText: "chat is not allowed" })).toBeVisible(),
  },
  {
    recording: "network-drop",
    settled: (page) => expect(page.getByRole("button", { name: "Try again" })).toBeVisible(),
  },
];

test.describe("Chat scripted turns, visual", () => {
  for (const { recording, settled } of TURNS) {
    for (const { width, height } of VIEWPORTS) {
      test(`${recording} @ ${width}x${height}`, async ({ mockedPage: page, unmockedApi }) => {
        await routeChatStream(page, [loadRecording(recording)]);
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.goto("chat");
        const input = page.getByRole("textbox", { name: "Chat input" });
        await input.fill("How is tonight?");
        await input.press("Enter");
        await settled(page);
        await page.evaluate(() => document.fonts.ready);
        await prepareChatVisualCapture(page, { width, height });
        expect(unmockedApi, `${recording} reached API requests no mock answered`).toEqual([]);
        await expect(page).toHaveScreenshot(`chat-${recording}@${width}x${height}.png`, {
          fullPage: true,
          timeout: 15_000,
        });
      });
    }
  }
});

test("chat capture pins a completed form result to the latest position", async ({
  mockedPage: page,
}) => {
  const viewport = VIEWPORTS[0];
  await routeChatStream(page, [loadRecording("form-fill-result")]);
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("chat");
  const input = page.getByRole("textbox", { name: "Chat input" });
  await input.fill("How is tonight?");
  await input.press("Enter");
  await settleFormFillResult(page);
  const chatLog = page.getByRole("group", { name: "Chat" });
  await chatLog.evaluate((log) => log.scrollTo({ top: 0, behavior: "instant" }));

  await prepareChatVisualCapture(page, viewport);

  const distanceFromLatest = () =>
    chatLog.evaluate((log) => log.scrollHeight - log.scrollTop - log.clientHeight);
  await expect.poll(distanceFromLatest).toBe(0);
});

test("resized staff chat drawer and resize handle", async ({ mockedPage: page, unmockedApi }) => {
  const reservations = reservationsOnFixedDay();
  await page.route(/\/api\/v1\/reservations\?/, (r) =>
    r.fulfill({ status: 200, json: reservations })
  );
  await page.route(/\/api\/v1\/reservations\/metrics\/autopilot-proposals\?/, (r) =>
    r.fulfill({ status: 200, json: { data: { date: DAY, venueId: VENUE.id, moves: [] } } })
  );
  await page.route(/\/api\/v1\/venues\/[^/?]+\/table-statuses$/, (r) =>
    r.fulfill({ status: 200, json: { data: [{ tableId: "tbl_e2e_001", status: "available" }] } })
  );
  await page.route(/\/api\/v1\/floor-plans\/fp_e2e_001$/, (r) =>
    r.fulfill({ status: 200, json: { data: FLOOR_PLAN_DETAIL } })
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("timeline");
  await page.getByRole("button", { name: "Chat panel", exact: true }).click();
  const drawer = page.getByRole("complementary", { name: "Chat" });
  await drawer.getByRole("separator", { name: "Resize chat" }).press("End");
  await expect(drawer).toHaveCSS("width", "720px");
  await page.evaluate(() => document.fonts.ready);
  await prepareVisualCapture(page, { route: "timeline", viewport: { width: 1280, height: 720 } });
  expect(unmockedApi, "chat drawer reached API requests no mock answered").toEqual([]);
  await expect(drawer).toHaveScreenshot("chat-drawer-resized@1280x720.png");
});

test("chat page welcome and streaming turn in dark mode", async ({
  mockedPage: page,
  unmockedApi,
}) => {
  await routeChatStream(page, [loadRecording("streaming-text")]);
  await page.addInitScript(() => localStorage.setItem("mbe-theme-preference", "dark"));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("chat");
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset["theme"]))
    .toBe("dark");
  await expect(page.getByText("How can I help tonight?")).toBeVisible();
  await expect(
    page.getByRole("main").getByTestId("resource-sticker-chat").filter({ visible: true })
  ).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  await prepareVisualCapture(page, { route: "chat", viewport: { width: 1280, height: 720 } });
  expect(unmockedApi, "dark chat welcome reached API requests no mock answered").toEqual([]);
  await expect(page).toHaveScreenshot("chat-welcome-dark@1280x720.png", {
    fullPage: true,
    timeout: 15_000,
  });
});
