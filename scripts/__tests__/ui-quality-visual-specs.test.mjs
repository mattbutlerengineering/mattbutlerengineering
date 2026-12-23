/**
 * Shape guard for the VR floor's visual specs + configs
 * (docs/features/ui-quality-loop/architecture.md § Components "VR floor").
 *
 * Each spec enumerates the coverage ledger's `page` rows for its app at test
 * time — an fs read of data, never an import — so a new route fails with a
 * missing snapshot instead of silently going uncovered. Each app's base config
 * ignores the spec, and its visual config collects only it, so the bare
 * `test:e2e` never double-runs it.
 *
 * Text-level, like ui-quality-capture-configs.test.mjs.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const read = (p) => readFileSync(resolve(ROOT, p), "utf8");

const APPS = ["marketing", "hospitality"];

function resolveFixedNow(app, spec) {
  const inline = spec.match(/const FIXED_NOW = new Date\("([^"]+)"\)/);
  if (inline) return inline[1];
  const alias = spec.match(/const FIXED_NOW = ([A-Z0-9_]+);/);
  if (!alias) return null;
  const name = alias[1];
  if (
    !new RegExp(
      `import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*"\\.\\/helpers\\/scenario-clock\\.js"`
    ).test(spec)
  ) {
    return null;
  }
  const helper = read(`apps/${app}/e2e/helpers/scenario-clock.ts`);
  return helper.match(new RegExp(`export const ${name} = new Date\\("([^"]+)"\\)`))?.[1] ?? null;
}

describe.each(APPS)("%s visual spec + configs", (app) => {
  const spec = read(`apps/${app}/e2e/visual.spec.ts`);
  const visualConfig = read(`apps/${app}/playwright.visual.config.ts`);
  const baseConfig = read(`apps/${app}/playwright.config.ts`);
  const noiseFloorConfig = read(`apps/${app}/playwright.noise-floor.config.ts`);

  it("reads the ledger and the route fixtures from disk, not through an import", () => {
    expect(spec).toMatch(/readFileSync/);
    expect(spec).toMatch(/metrics\/ui-quality-ledger\.jsonl/);
    expect(spec).toMatch(/scripts\/ui-quality\/route-fixtures\.json/);
    expect(spec).not.toMatch(/^import[^;]*ui-quality-ledger/m);
    expect(spec).toMatch(new RegExp(`const APP = "${app}";`));
    expect(spec).toMatch(/row\.app === APP && row\.kind === "page"/);
  });

  it("screenshots every page at 1280×720 and 375×812 after reduced motion + networkidle", () => {
    expect(spec).toMatch(/width:\s*1280,\s*height:\s*720/);
    expect(spec).toMatch(/width:\s*375,\s*height:\s*812/);
    expect(spec).toMatch(/reducedMotion:\s*"reduce"/);
    expect(spec).toMatch(/waitForLoadState\("networkidle"\)/);
    expect(spec).toMatch(/toHaveScreenshot\(/);
  });

  it("passes no tolerance at a call site — the config owns it", () => {
    const calls = [...spec.matchAll(/toHaveScreenshot\s*\(([\s\S]*?)\)\s*;/g)];
    expect(calls.length).toBeGreaterThan(0);
    for (const [, args] of calls) expect(args).not.toMatch(/threshold|maxDiffPixel/);
  });

  it("the visual config collects only visual.spec.ts, into e2e/screenshots/", () => {
    // hospitality also collects chat-visual.spec.ts (#11916)
    expect(visualConfig).toMatch(/testMatch:\s*\/(\(chat-\)\?)?visual\\\.spec\\\.ts\$\//);
    expect(visualConfig).toMatch(/testIgnore:\s*\[\]/);
    expect(visualConfig).toMatch(
      /snapshotPathTemplate:\s*"\{testDir\}\/screenshots\/\{arg\}\{ext\}"/
    );
    expect(visualConfig).toMatch(/\bthreshold\s*:/);
    expect(visualConfig).toMatch(/\bmaxDiffPixels\s*:/);
  });

  it("the base config ignores visual.spec.ts, so bare test:e2e never runs it", () => {
    expect(baseConfig).toMatch(/testIgnore:\s*\[[^\]]*"\*\*\/visual\.spec\.ts"[^\]]*\]/);
  });

  // Verify's e2e-selector-drift-reviewer FLAG (breakdown Milestone 5b): a
  // baseline of an error state records the error as correct.
  it("fails a row that reaches a same-origin /api/ or /public/ request no mock answered", () => {
    expect(spec).toMatch(/unmockedApi/);
    expect(spec).toMatch(/\(api\|public\)/);
    expect(spec).toMatch(/expect\(unmockedApi[^)]*\)\.toEqual\(\[\]\)/);
  });

  it("pins the clock to an explicit UTC instant and the browser to UTC", () => {
    const fixedNow = resolveFixedNow(app, spec);
    expect(fixedNow).toMatch(/^[0-9-]+T[0-9:]+Z$/);
    expect(visualConfig).toMatch(/timezoneId:\s*"UTC"/);
  });

  it("has a perturbed noise-floor config over the visual one", () => {
    expect(noiseFloorConfig).toMatch(/from "\.\/playwright\.visual\.config"/);
    expect(noiseFloorConfig).toMatch(/stylePath/);
  });
});

describe("hospitality visual spec — mocked API, fixed clock, the setup auth project", () => {
  const spec = read("apps/hospitality/e2e/visual.spec.ts");
  const visualConfig = read("apps/hospitality/playwright.visual.config.ts");

  it("uses mockedPage and a fixed clock, and covers auth0 rows too", () => {
    const usesSharedFixture = /from "\.\/fixtures\.js"/.test(spec);
    const pinsCustomMockedPage =
      /mockedPage:\s*async\s*\(\{\s*page\s*\},\s*use\)\s*=>\s*\{[\s\S]*?mockApi\(page,\s*\{\s*now:\s*FIXED_NOW[\s\S]*?page\.goto\(""\)/.test(
        spec
      ) && /await pinClock\(page,\s*FIXED_NOW\)/.test(spec);
    expect(usesSharedFixture || pinsCustomMockedPage).toBe(true);
    expect(spec).toMatch(/mockedPage/);
    expect(spec).toMatch(/clock\.setFixedTime/);
    expect(spec).not.toMatch(/auth === "public"/);
  });

  it("screenshots a built bundle through vite preview, never the dev server", () => {
    expect(visualConfig).toMatch(/webServer:\s*\{/);
    expect(visualConfig).toMatch(/vite build/);
    expect(visualConfig).toMatch(/vite preview/);
    expect(visualConfig).not.toMatch(/\bdev\b.*--port/);
    expect(visualConfig).toMatch(/reuseExistingServer:\s*false/);
  });

  it("re-bases the stored session's expires_at on FIXED_NOW, so the fixed clock cannot trip a refresh", () => {
    expect(spec).toMatch(/expires_at/);
    expect(spec).toMatch(/FIXED_NOW\.getTime\(\)/);
  });

  it("holds the SSE stream open in-page instead of letting it reconnect", () => {
    expect(spec).toMatch(/events\\?\/stream/);
    expect(spec).toMatch(/ReadableStream/);
  });

  it("keeps projects [setup, chromium] with chromium depending on setup", () => {
    expect(visualConfig).toMatch(/name:\s*"setup"/);
    expect(visualConfig).toMatch(/testMatch:\s*\/auth\\\.setup\\\.ts\//);
    expect(visualConfig).toMatch(/dependencies:\s*\["setup"\]/);
  });
});

// ui-quality-loop review M3: four marketing pages render committed JSON under
// apps/marketing/public/ that automation rewrites about twice a day. A
// baseline over the live file goes red on every metrics PR with nothing wrong
// in the product, so the visual rows read frozen copies instead.
describe("marketing visual spec — frozen data, never automation-rewritten JSON (review M3)", () => {
  const spec = read("apps/marketing/e2e/visual.spec.ts");
  const DATA_FILES = ["sensor-report", "ai-health-trends", "metrics", "acmm-report"];

  it.each(DATA_FILES)(
    "answers /%s.json from a frozen fixture under e2e/fixtures/visual/",
    (name) => {
      expect(spec).toMatch(new RegExp(`"/${name}\\.json"`));
      const fixture = JSON.parse(read(`apps/marketing/e2e/fixtures/visual/${name}.json`));
      expect(Object.keys(fixture).length).toBeGreaterThan(0);
    }
  );

  it("reads the frozen fixtures, never apps/marketing/public/", () => {
    expect(spec).toMatch(/fixtures\/visual\//);
    expect(spec).not.toMatch(/public\/[\w-]+\.json/);
  });

  it("widens the unmocked-request guard to any same-origin .json fetch", () => {
    expect(spec).toMatch(/\\\.json\$/);
  });

  it("pins FIXED_NOW after every frozen fixture's generated_at, so no page reads its data as from the future", () => {
    const fixedNow = Date.parse(spec.match(/const FIXED_NOW = new Date\("([^"]+)"\)/)[1]);
    for (const name of DATA_FILES) {
      const fixture = JSON.parse(read(`apps/marketing/e2e/fixtures/visual/${name}.json`));
      const generated = Date.parse(fixture.generated_at ?? fixture.generatedAt);
      expect(generated, name).toBeLessThan(fixedNow);
    }
  });
});

// ui-quality-loop review M2: marketing `/` baselined empty "Projects" and
// "Elsewhere" — scroll-reveal sections stay at opacity 0 until scrolled into
// view, and a fullPage screenshot never scrolls. The row reveals them first.
describe("marketing visual spec — scroll-revealed sections are rendered, never hidden (review M2)", () => {
  const spec = read("apps/marketing/e2e/visual.spec.ts");

  it("reveals scroll-triggered content with the shared capture helper before the screenshot", () => {
    expect(spec).toMatch(
      /import \{[^}]*\brevealLazyContent\b[^}]*\} from "@mbe\/ui-quality-capture"/
    );
    const reveal = spec.indexOf("await revealLazyContent(page)");
    expect(reveal).toBeGreaterThan(-1);
    expect(reveal).toBeLessThan(spec.indexOf("toHaveScreenshot("));
  });

  it("does not mask or hide the sections to get a stable shot", () => {
    expect(spec).not.toMatch(/\bmask\s*:/);
    expect(spec).not.toMatch(/data-reveal[^\n]*(display|visibility|opacity)/);
  });
});

// ui-quality-loop review M5: a hospitality row could baseline a redirect
// (`admin` → `/` for a non-admin session) or an empty grid (mockApi dates
// reservations on the runner's real day, the browser clock sits on FIXED_NOW's).
describe("hospitality visual spec — every row lands where it asked, on a populated day (review M5)", () => {
  const spec = read("apps/hospitality/e2e/visual.spec.ts");
  const body = spec.slice(spec.indexOf("for (const { route } of pages)"));

  it("asserts the landed URL is the requested route before the screenshot", () => {
    const landed = body.indexOf("toHaveURL(");
    expect(landed).toBeGreaterThan(-1);
    expect(landed).toBeLessThan(body.indexOf("toHaveScreenshot("));
  });

  it("serves the reservations list dated on FIXED_NOW's day, not the runner's", () => {
    expect(spec).toMatch(/\/\\\/api\\\/v1\\\/reservations\\\?\//);
    expect(spec).toMatch(/reservations-list/);
    expect(spec).not.toMatch(/\blocalDay\(/);
  });

  it("names each designed redirect it accepts, rather than accepting any landing", () => {
    expect(spec).toMatch(/const LANDS_ON: Record<string, string> = \{\s*"\/": "timeline"\s*\}/);
  });

  it("captures `setup` as the standing Venue Setup page, with no stub to keep the venue unready", () => {
    // /setup is not bounced for an operational venue any more, so the row needs no special mock.
    expect(spec).not.toMatch(/route === "setup"/);
    expect(spec).not.toMatch(/floor-plans\\\?/);
  });

  it("fails a row that renders the router's error boundary instead of its page", () => {
    const guard = body.indexOf('getByText("Unexpected Application Error")');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(body.indexOf("toHaveScreenshot("));
  });

  it("pins FIXED_NOW inside the service window, so the timeline scrolls onto the fixture's reservations", () => {
    const now = new Date(resolveFixedNow("hospitality", spec));
    const fixture = JSON.parse(read("apps/hospitality/e2e/fixtures/reservations-list.json"));
    const firstStart = Math.min(
      ...fixture.data.map((r) => Number(String(r.startTime).slice(11, 13)))
    );
    // The grid scrolls to "now"; a now hours before service leaves every block off-screen.
    expect(now.getUTCHours()).toBeGreaterThanOrEqual(firstStart - 1);
    expect(now.getUTCHours()).toBeLessThan(firstStart + 1);
  });

  it("captures `admin` with an admin session instead of letting it redirect", () => {
    expect(spec).toMatch(/permissions:\s*\["admin"\]/);
    expect(spec).toMatch(/route === "admin"/);
  });

  it("captures `availability/special-dates` with a closure and a special-hours date, for that route only", () => {
    // The shared config has no date rules, which baselines the page's empty state (#10260).
    const fixture = spec.slice(
      spec.indexOf("function specialDatesConfigFixture()"),
      spec.indexOf("/** A route whose populated state needs a query string")
    );
    expect(fixture).toMatch(/kind: "closed"/);
    expect(fixture).toMatch(/kind: "different_hours"/);
    // Fixed dates after FIXED_NOW's day: an upcoming row, the same on every run.
    const day = resolveFixedNow("hospitality", spec).slice(0, 10);
    const dates = [...fixture.matchAll(/(?:startsOn|endsOn): "(\d{4}-\d{2}-\d{2})"/g)].map(
      (m) => m[1]
    );
    expect(dates.length).toBeGreaterThanOrEqual(4);
    for (const date of dates) expect(date > day).toBe(true);
    expect(body).toMatch(
      /if \(route === "availability\/special-dates"\) \{[\s\S]*?specialDatesConfigFixture\(\)/
    );
  });
});
