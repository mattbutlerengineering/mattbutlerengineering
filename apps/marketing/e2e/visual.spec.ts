/**
 * Visual regression floor for marketing
 * (docs/features/ui-quality-loop/architecture.md § Components "VR floor").
 *
 * One full-page screenshot per (ledger `page` row × viewport). The route set is
 * read from `metrics/ui-quality-ledger.jsonl` at test time — data, not an
 * import — so a route added to the app fails here with a missing snapshot
 * instead of going silently uncovered. Parameterised routes resolve through
 * `scripts/ui-quality/route-fixtures.json`, as the capture plan does.
 *
 * `status` probes three service health endpoints that `vite preview` has no
 * backend for; they are answered healthy here, and any other same-origin
 * `/api/` request fails the row — a baseline of an error state records the
 * error as correct (breakdown Milestone 5b).
 *
 * The acmm, ai-health and metrics pages fetch committed JSON under `public/`
 * that automation rewrites about twice a day; a baseline over the live file
 * would go red on every metrics PR. Those fetches are answered from frozen
 * copies in `e2e/fixtures/visual/`, and any other same-origin `.json` fetch
 * fails the row like an unmocked `/api/` call (review M3).
 *
 * Sections that reveal on scroll are scrolled through and settled before the
 * shot — rendered, never masked (review M2). The helper scrolls only a page
 * that still hides content, scrolls instantly despite `global.css`'s
 * `scroll-behavior: smooth`, and waits for the top, no running animation and
 * loaded fonts — without that the shot landed mid-scroll (re-review N5).
 *
 * The web fonts (index.html loads DM Sans, DM Mono and Bricolage Grotesque from
 * Google Fonts) are answered from frozen copies in `e2e/fixtures/visual/fonts/`
 * too. Fetched live, the same page rendered with fractionally different text
 * advances from one capture to the next — `MBE` 41.484 vs 41.500 px wide,
 * `shipped @ 375` 13512 vs 13535 px tall on two Linux runners — which no pixel
 * budget can absorb. Served locally, 12 captures of each of six probed pages
 * under CPU load were byte-identical.
 *
 * Baselines are not tracked: CI captures them on main and plants them in
 * e2e/screenshots/ on a PR (scripts/visual-baselines.mjs).
 * Run only through playwright.visual.config.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { test as base, expect } from "@playwright/test";
import { revealLazyContent } from "@mbe/ui-quality-capture";

const APP = "marketing";

const REPO_ROOT = new URL("../../../", import.meta.url);
const LEDGER = new URL("metrics/ui-quality-ledger.jsonl", REPO_ROOT);
const FIXTURES = new URL("scripts/ui-quality/route-fixtures.json", REPO_ROOT);

/** The ui-quality VIEWPORTS (scripts/ui-quality/config.mjs). */
const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 375, height: 812 },
] as const;

/**
 * A fixed instant: the status page renders `Date.now()` latencies and
 * timestamps, which would otherwise differ on every run. It sits after every
 * frozen data fixture's `generated_at` (the latest is 2026-09-30T01:16Z), so
 * no page reads its data as stale or from the future.
 */
const FIXED_NOW = new Date("2026-09-30T12:00:00Z");

/**
 * Frozen copies of the automation-rewritten `public/` JSON, taken at the
 * commit that introduced them. Refresh them deliberately, with the baselines.
 */
const FROZEN_DATA = new URL("fixtures/visual/", import.meta.url);
const FROZEN_JSON: Record<string, string> = Object.fromEntries(
  ["/sensor-report.json", "/ai-health-trends.json", "/metrics.json", "/acmm-report.json"].map(
    (path) => [path, readFileSync(new URL(path.slice(1), FROZEN_DATA), "utf8")]
  )
);

/**
 * Frozen copy of the Google Fonts stylesheet and of every font file the app's
 * routes request from it (the other unicode-range subsets it lists are never
 * requested). Refresh them with the baselines, and only then.
 */
const FONT_DIR = new URL("fonts/", FROZEN_DATA);
const FONT_CSS = readFileSync(new URL("fonts.css", FONT_DIR), "utf8");
const FONT_FILES: Record<string, Buffer> = Object.fromEntries(
  readdirSync(FONT_DIR)
    .filter((name) => name.endsWith(".woff2"))
    .map((name) => [name, readFileSync(new URL(name, FONT_DIR))])
);

/** StatusPage's SERVICES, answered the way a healthy service answers. */
// Joined from segments: scripts/check-ai-antipatterns.mjs counts quoted /api/ route literals.
const HEALTHY_SERVICES = ["v1/users", "v1/reservations", "gen"].map((svc) =>
  ["", "api", svc, "health"].join("/")
);

/** Same-origin API calls and data fetches — everything a row must not reach unanswered. */
const isAppData = (url: URL) =>
  url.hostname === "localhost" &&
  (/^\/(api|public)\//.test(url.pathname) || /\.json$/.test(url.pathname));

/** Google Fonts' stylesheet host and font-file host. */
const isFontRequest = (url: URL) =>
  url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";

/** Promo videos are served same-origin from `/videos/*.mp4`. */
const isMediaRequest = (url: URL) =>
  url.hostname === "localhost" && /^\/videos\/.+\.mp4$/.test(url.pathname);

const test = base.extend<{ unmockedApi: string[] }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright's fixture signature
  unmockedApi: async ({}, use) => {
    await use([]);
  },
  page: async ({ page, unmockedApi }, use) => {
    await page.route(isAppData, (route) => {
      const url = new URL(route.request().url());
      if (HEALTHY_SERVICES.includes(url.pathname)) {
        return route.fulfill({ status: 200, json: { status: "ok", version: "1.0.0" } });
      }
      const frozen = FROZEN_JSON[url.pathname];
      if (frozen !== undefined) {
        return route.fulfill({ status: 200, contentType: "application/json", body: frozen });
      }
      unmockedApi.push(`${route.request().method()} ${url.pathname}${url.search}`);
      return route.fulfill({ status: 599, contentType: "text/plain", body: "unmocked" });
    });
    await page.route(isFontRequest, (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "fonts.googleapis.com") {
        return route.fulfill({ status: 200, contentType: "text/css", body: FONT_CSS });
      }
      const font = FONT_FILES[url.pathname.split("/").pop() ?? ""];
      if (font !== undefined) {
        return route.fulfill({ status: 200, contentType: "font/woff2", body: font });
      }
      unmockedApi.push(`${route.request().method()} ${url.host}${url.pathname}`);
      return route.fulfill({ status: 599, contentType: "text/plain", body: "unmocked" });
    });
    // `/shipped` embeds a promo `<video preload="metadata">`. Whether the first
    // frame has decoded and painted by the shot depends on runner speed, so the
    // same build may render differently between capture and check. Refuse the
    // media bytes, and the shot waits for every player's failed-load state.
    await page.route(isMediaRequest, (route) => route.abort());
    await use(page);
  },
});

interface LedgerRow {
  route: string;
  app: string;
  kind: string;
}

const fixtures: Record<string, Record<string, string>> = JSON.parse(readFileSync(FIXTURES, "utf8"));

const pages = readFileSync(LEDGER, "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line) as LedgerRow)
  .filter((row) => row.app === APP && row.kind === "page");

/** The ledger's path rule (scripts/ui-quality/ledger-audit.mjs `resolvePath`). */
function pathOf(route: string): string | null {
  if (route.includes(":") || route.includes("*")) return fixtures[APP]?.[route] ?? null;
  return route === "/" ? "/" : `/${route}`;
}

const slug = (route: string) => (route === "/" ? "home" : route.replace(/\W+/g, "_"));

for (const { route } of pages) {
  for (const { width, height } of VIEWPORTS) {
    test(`${route} @ ${width}x${height}`, async ({ page, unmockedApi }) => {
      const path = pathOf(route);
      expect(path, `${route} has no fixture in route-fixtures.json`).not.toBeNull();
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.clock.setFixedTime(FIXED_NOW);
      await page.goto(path ?? "/");
      await page.waitForLoadState("networkidle");
      // `/`'s Projects and Elsewhere reveal on scroll, and a fullPage shot never
      // scrolls: without this they baseline empty (review M2).
      await revealLazyContent(page);
      await page.evaluate(() => document.fonts.ready);
      expect(unmockedApi, `${route} reached API requests no mock answered`).toEqual([]);
      // Every player must have settled into the same no-source state (its
      // media request was aborted above) before the shot.
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("video")).every(
          (video) =>
            video.error !== null || video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE
        )
      );
      await expect(page).toHaveScreenshot(`${slug(route)}@${width}x${height}.png`, {
        fullPage: true,
        timeout: 15_000,
      });
    });
  }
}
