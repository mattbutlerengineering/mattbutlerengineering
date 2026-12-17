/**
 * ui-quality-capture — the shared half of every app's ui-quality capture spec
 * (docs/features/ui-quality-loop/architecture.md § Components "Capture",
 * § Interfaces "Capture spec").
 *
 * `capturePage(page, route, opts)` visits one planned route and returns its
 * `manifest.jsonl` row: a full-page screenshot per viewport (written to
 * `opts.outDir`, `file` relative to it, i.e. to the manifest), one
 * viewport-only `fold` shot at the first viewport (the taste rater's unit; a
 * row without one is not taste-eligible), the full axe-core result
 * (every impact, `color-contrast` on), uncaught page errors, console errors,
 * failed same-origin requests, same-origin links, and a blank-render measure.
 * It never throws: a route that fails to load (or whose axe run fails) still
 * yields a row, carrying `error`, so `ledger.mjs record` can mark it.
 *
 * Lives in `@mbe/ui-quality-capture` because dependency-cruiser's
 * `apps-not-imported` rule keeps capture inside each app's e2e boundary
 * (hospitality needs its own `mockApi`), so the shared logic has to be a
 * workspace package. Import only from e2e code:
 * `@mbe/ui-quality-capture`.
 */
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";

export interface Viewport {
  width: number;
  height: number;
}

export interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: Array<{ target: unknown }>;
}

export interface ManifestRow {
  route: string;
  path: string;
  screenshots: Array<{ viewport: string; file: string; sha256: string }>;
  axe: { violations: AxeViolation[] };
  page_errors: string[];
  console_errors: string[];
  failed_requests: Array<{ url: string; reason: string }>;
  links: string[];
  blank: { text_chars: number; painted_ratio: number };
  ms: number;
  /** Viewport-only shot at the first viewport; absent when it failed — never an `error`. */
  fold?: { viewport: string; file: string; sha256: string };
  error?: string;
}

/** The slice of Playwright's `Page` capture touches — a fake one drives the tests. */
export type CapturePageLike = Pick<
  Page,
  "emulateMedia" | "setViewportSize" | "goto" | "waitForLoadState" | "evaluate" | "screenshot"
> & {
  // `any`, not `never`: a real Page's `on` is overloaded per event, and TS checks
  // callback parameters one way only, so each payload (`Page`, `Error`, ...) must
  // be assignable to this param; `never` rejected every real Page (found when
  // apps' e2e/ joined typecheck), `unknown` would reject the typed handlers below.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, handler: (arg: any) => void): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  off(event: string, handler: (arg: any) => void): unknown;
};

interface RawAxe {
  violations: Array<{
    id: string;
    impact?: string | null;
    help: string;
    nodes: Array<{ target: unknown }>;
  }>;
}

export interface CaptureOptions {
  /** e.g. `http://127.0.0.1:4173` — the `vite preview` origin */
  baseUrl: string;
  /** the concrete path planned for this route (fixture-resolved) */
  path: string;
  /** `.ui-quality/captures/<app>/` — created if absent */
  outDir: string;
  viewports: readonly Viewport[];
  /** Runs axe on the loaded page. Defaults to `@axe-core/playwright`'s AxeBuilder. */
  analyzeAxe?: (page: CapturePageLike) => Promise<RawAxe>;
  /** Navigation timeout — one route's timeout fails only that row. */
  timeoutMs?: number;
}

const NAVIGATION_TIMEOUT_MS = 30_000;
const SETTLE_TIMEOUT_MS = 5_000;

/**
 * Runs in the page. A string, not a function, so this package needs no DOM
 * lib: main landmark text length, and the share of a 10×10 grid of viewport
 * points covered by something other than the root elements.
 */
const PROBE_SCRIPT = `(() => {
  const main = document.querySelector("main, [role=main]") || document.body;
  const text_chars = ((main && main.innerText) || "").trim().length;
  const w = window.innerWidth, h = window.innerHeight;
  let painted = 0;
  for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) {
    const el = document.elementFromPoint((i + 0.5) * w / 10, (j + 0.5) * h / 10);
    if (el && el !== document.documentElement && el !== document.body) painted++;
  }
  const hrefs = Array.from(document.querySelectorAll("a[href]"), (a) => a.href);
  return { hrefs, text_chars, painted_ratio: painted / 100 };
})()`;

/**
 * Runs in the page: true while any element carries a below-1 inline opacity —
 * content a scroll reveal has not shown yet (rialto's `useScrollReveal` keeps
 * it at Framer's `initial="hidden"` until it is 80 px inside the viewport).
 */
export const HIDDEN_SCRIPT = `Array.from(document.querySelectorAll("[style*=opacity]")).some(
  (el) => el.style.opacity !== "" && Number(el.style.opacity) < 1
)`;

/**
 * Runs in the page: scrolls it through, top to bottom in steps of 80 % of the
 * viewport, one double-rAF per step so IntersectionObservers fire, then back
 * to the top. Content that reveals on scroll is otherwise never shown to a
 * `fullPage` screenshot, which does not scroll (review M2). Every scroll is
 * `behavior: "instant"`: under a page's `scroll-behavior: smooth` (marketing's
 * `global.css`) a plain `scrollTo` animates, so the steps never landed and the
 * return to the top was still running when the shot was taken (re-review N5).
 */
export const REVEAL_SCRIPT = `(async () => {
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const to = (top) => window.scrollTo({ top, left: 0, behavior: "instant" });
  const step = Math.max(1, Math.floor(window.innerHeight * 0.8));
  for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
    to(y);
    await frame();
  }
  to(document.documentElement.scrollHeight);
  await frame();
  to(0);
  await frame();
})()`;

/**
 * Runs in the page: true once the page is at the top, no CSS/Web animation is
 * running (Framer's reveal runs as Web Animations), web fonts are loaded, and
 * no element carries a mid-reveal inline opacity.
 */
export const SETTLED_SCRIPT = `window.scrollY === 0 &&
  document.getAnimations().length === 0 &&
  document.fonts.status === "loaded" &&
  Array.from(document.querySelectorAll("[style*=opacity]")).every(
    (el) => el.style.opacity === "" || Number(el.style.opacity) >= 1
  )`;

/** Runs in the page: resolves after two animation frames, so the settled state is painted. */
const FRAMES_SCRIPT = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`;

const REVEAL_SETTLE_MS = 3_000;
const REVEAL_POLL_MS = 100;

/**
 * Scroll-triggered content, revealed and settled before a screenshot. Scrolls
 * only when something is still hidden — a page with nothing to reveal is never
 * scrolled, so it cannot pick up scroll-induced render state (re-review N5).
 * Either way it waits at most {@link REVEAL_SETTLE_MS} for
 * {@link SETTLED_SCRIPT}, then two frames, and returns — a page that keeps a
 * translucent element or an endless animation by design is captured as it is,
 * not failed.
 */
export async function revealLazyContent(page: Pick<Page, "evaluate">): Promise<void> {
  if (await page.evaluate(HIDDEN_SCRIPT)) await page.evaluate(REVEAL_SCRIPT);
  const deadline = Date.now() + REVEAL_SETTLE_MS;
  while (!(await page.evaluate(SETTLED_SCRIPT)) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, REVEAL_POLL_MS));
  }
  await page.evaluate(FRAMES_SCRIPT);
}

interface Probe {
  hrefs: string[];
  text_chars: number;
  painted_ratio: number;
}

/** `baseUrl` with a trailing slash, so relative joins stay under the app's base path. */
const asBase = (baseUrl: string) => (baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);

/**
 * In-app links: hrefs on the app's origin and under its base path, as sorted,
 * deduped app-relative pathnames (`/rialto/components/x` under `/rialto/` →
 * `/components/x`). External, other-app, non-http and unparseable hrefs are
 * dropped; query and fragment are ignored.
 */
export function sameOriginLinks(hrefs: readonly string[], baseUrl: string): string[] {
  const base = new URL(asBase(baseUrl));
  const paths = new Set<string>();
  for (const href of hrefs) {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    if (url.origin === base.origin && url.pathname.startsWith(base.pathname)) {
      paths.add(`/${url.pathname.slice(base.pathname.length)}`);
    }
  }
  return [...paths].sort();
}

export interface CapturePlan {
  entries: Array<{ route: string; path: string; viewports: Viewport[] }>;
  outDir: string;
  manifestPath: string;
}

/**
 * The app's slice of `$UI_QUALITY_PLAN` (`ledger.mjs due`'s
 * `.ui-quality/plan.json`, `{ app → [{ route, path, viewports }] }`). Captures
 * go beside the plan, in `captures/<app>/`. Read-only — Playwright loads a
 * spec file in the runner and again in every worker, so truncating here
 * would race the rows already written.
 */
export function loadCapturePlan(
  app: string,
  env: Record<string, string | undefined> = process.env
): CapturePlan {
  const planPath = env.UI_QUALITY_PLAN;
  const outDir = planPath ? join(dirname(planPath), "captures", app) : "";
  const none = { entries: [], outDir, manifestPath: join(outDir, "manifest.jsonl") };
  if (!planPath) return none;
  const plan = JSON.parse(readFileSync(planPath, "utf8")) as Record<string, CapturePlan["entries"]>;
  return { ...none, entries: plan[app] ?? [] };
}

/**
 * Start this run's manifest empty — only in the run's first worker
 * (`testInfo.workerIndex === 0`). Playwright replaces a worker after a failed
 * test with a new, higher index; that worker must append, not wipe.
 */
export function resetManifest(plan: CapturePlan, workerIndex: number): void {
  if (workerIndex !== 0 || plan.entries.length === 0) return;
  mkdirSync(plan.outDir, { recursive: true });
  writeFileSync(plan.manifestPath, "");
}

/** One JSONL line per captured route. */
export function appendManifestRow(plan: CapturePlan, row: ManifestRow): void {
  appendFileSync(plan.manifestPath, `${JSON.stringify(row)}\n`);
}

/** `book/:venueSlug` @ 1280×720 → `book-venueSlug@1280x720.png`; `/` → `root`, `*` → `not-found`. */
export function screenshotName(route: string, viewport: Viewport): string {
  const slug =
    route === "/"
      ? "root"
      : route === "*"
        ? "not-found"
        : // The first pass collapses every separator run to one "-", so at most
          // one survives at each end — trim it without a backtracking `-+$`.
          route.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug}@${viewport.width}x${viewport.height}.png`;
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function defaultAnalyzeAxe(page: CapturePageLike): Promise<RawAxe> {
  const { AxeBuilder } = await import("@axe-core/playwright");
  return new AxeBuilder({ page: page as unknown as Page }).analyze();
}

function trimAxe(raw: RawAxe): { violations: AxeViolation[] } {
  return {
    violations: raw.violations.map((v) => ({
      id: v.id,
      impact: v.impact ?? null,
      help: v.help,
      nodes: v.nodes.map((n) => ({ target: n.target })),
    })),
  };
}

/** Subscribes to the page's failure events; returns the collected lists and an unsubscribe. */
function listen(page: CapturePageLike, origin: string) {
  const page_errors: string[] = [];
  const console_errors: string[] = [];
  const failed_requests: Array<{ url: string; reason: string }> = [];
  const sameOrigin = (url: string) => {
    try {
      return new URL(url).origin === origin;
    } catch {
      return false;
    }
  };
  const handlers: Record<string, Parameters<CapturePageLike["on"]>[1]> = {
    pageerror: (err: Error) => page_errors.push(err.message),
    console: (msg: { type(): string; text(): string }) => {
      if (msg.type() === "error") console_errors.push(msg.text());
    },
    requestfailed: (req: {
      url(): string;
      failure(): { errorText: string } | null;
      resourceType?(): string;
    }) => {
      if (!sameOrigin(req.url())) return;
      const reason = req.failure()?.errorText ?? "failed";
      // The browser cancels in-flight media range requests on its own (preload=metadata);
      // that is not a broken asset (#12658).
      if (reason === "net::ERR_ABORTED" && req.resourceType?.() === "media") return;
      failed_requests.push({ url: req.url(), reason });
    },
    response: (res: { url(): string; status(): number }) => {
      if (res.status() >= 400 && sameOrigin(res.url())) {
        failed_requests.push({ url: res.url(), reason: `HTTP ${res.status()}` });
      }
    },
  };
  for (const [event, handler] of Object.entries(handlers)) page.on(event, handler);
  const stop = () => {
    for (const [event, handler] of Object.entries(handlers)) page.off(event, handler);
  };
  return { page_errors, console_errors, failed_requests, stop };
}

async function screenshotAll(page: CapturePageLike, route: string, opts: CaptureOptions) {
  const shots: ManifestRow["screenshots"] = [];
  for (const viewport of opts.viewports) {
    await page.setViewportSize(viewport);
    const file = screenshotName(route, viewport);
    const path = join(opts.outDir, file);
    const bytes = await page.screenshot({ path, fullPage: true });
    shots.push({ viewport: `${viewport.width}x${viewport.height}`, file, sha256: sha256(bytes) });
  }
  return shots;
}

/** `root@1280x720.png` → `root@1280x720.fold.png` */
export function foldName(route: string, viewport: Viewport): string {
  return screenshotName(route, viewport).replace(/\.png$/, ".fold.png");
}

/**
 * The fold: what a visitor sees before scrolling, at the first viewport. A
 * failure here is swallowed — the row keeps its full pages and simply has no
 * `fold`, so it is not taste-eligible.
 */
async function screenshotFold(page: CapturePageLike, route: string, opts: CaptureOptions) {
  const [viewport] = opts.viewports;
  if (!viewport) return undefined;
  try {
    await page.setViewportSize(viewport);
    const file = foldName(route, viewport);
    const bytes = await page.screenshot({ path: join(opts.outDir, file), fullPage: false });
    return { viewport: `${viewport.width}x${viewport.height}`, file, sha256: sha256(bytes) };
  } catch {
    return undefined;
  }
}

/** Visit one route and return its manifest row. Never throws. */
export async function capturePage(
  page: CapturePageLike,
  route: string,
  opts: CaptureOptions
): Promise<ManifestRow> {
  const started = Date.now();
  const origin = new URL(opts.baseUrl).origin;
  const events = listen(page, origin);
  const row: ManifestRow = {
    route,
    path: opts.path,
    screenshots: [],
    axe: { violations: [] },
    page_errors: events.page_errors,
    console_errors: events.console_errors,
    failed_requests: events.failed_requests,
    links: [],
    blank: { text_chars: 0, painted_ratio: 0 },
    ms: 0,
  };
  try {
    mkdirSync(opts.outDir, { recursive: true });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const [first] = opts.viewports;
    if (first) await page.setViewportSize(first);
    await page.goto(new URL(opts.path.replace(/^\/+/, ""), asBase(opts.baseUrl)).href, {
      waitUntil: "load",
      timeout: opts.timeoutMs ?? NAVIGATION_TIMEOUT_MS,
    });
    await page.waitForLoadState("networkidle", { timeout: SETTLE_TIMEOUT_MS }).catch(() => {});
    const probe = (await page.evaluate(PROBE_SCRIPT)) as Probe;
    row.links = sameOriginLinks(probe.hrefs, opts.baseUrl);
    row.blank = { text_chars: probe.text_chars, painted_ratio: probe.painted_ratio };
    // A failed reveal is not a failed route: the shots are still taken, as before.
    await revealLazyContent(page).catch(() => {});
    row.axe = trimAxe(await (opts.analyzeAxe ?? defaultAnalyzeAxe)(page));
    row.screenshots = await screenshotAll(page, route, opts);
    const fold = await screenshotFold(page, route, opts);
    if (fold) row.fold = fold;
  } catch (err) {
    row.error = message(err);
  } finally {
    events.stop();
  }
  row.ms = Date.now() - started;
  return row;
}
