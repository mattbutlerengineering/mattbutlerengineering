import { readdirSync, readFileSync } from "node:fs";
import type { Page, Route } from "@playwright/test";

export interface ScrollTarget {
  readonly left: number;
  readonly top: number;
}

export interface ResolvedScrollTargets {
  readonly nav: ScrollTarget;
  readonly content: ScrollTarget;
}

export interface ObservedScroll extends ScrollTarget {
  readonly scrollWidth: number;
  readonly scrollHeight: number;
}

export interface ObservedScrollPositions {
  readonly nav: ObservedScroll | null;
  readonly content: ObservedScroll | null;
}

export interface ScrollMismatch {
  readonly scroller: "nav" | "content";
  readonly expected: ScrollTarget;
  readonly actual: ScrollTarget | null;
}

export interface PrepareVisualCaptureOptions {
  readonly route: string;
  readonly viewport: { readonly width: number; readonly height: number };
  /** Explicit navigation scroller target (defaults to top-left `{ left: 0, top: 0 }`). */
  readonly nav?: Partial<ScrollTarget>;
  /** Explicit document/main content scroller target (defaults to top-left `{ left: 0, top: 0 }`). */
  readonly content?: Partial<ScrollTarget>;
  /** Consecutive animation frames both scrollers must hold their target (default `2`). */
  readonly stableFrames?: number;
  /** Maximum animation frames to check before failing (default `10`). */
  readonly maxFrames?: number;
}

/** Normalizes optional nav/content scroll targets to top-left `(0, 0)`. */
export function resolveScrollTargets(
  options?: Pick<PrepareVisualCaptureOptions, "nav" | "content">
): ResolvedScrollTargets {
  return {
    nav: {
      left: options?.nav?.left ?? 0,
      top: options?.nav?.top ?? 0,
    },
    content: {
      left: options?.content?.left ?? 0,
      top: options?.content?.top ?? 0,
    },
  };
}

/** Checks observed navigation and content scroll offsets independently against their targets. */
export function checkScrollPositions(
  observed: ObservedScrollPositions,
  targets: ResolvedScrollTargets,
  tolerance = 0
): ScrollMismatch[] {
  const mismatches: ScrollMismatch[] = [];

  if (observed.nav === null) {
    if (targets.nav.left !== 0 || targets.nav.top !== 0) {
      mismatches.push({ scroller: "nav", expected: targets.nav, actual: null });
    }
  } else if (
    Math.abs(observed.nav.left - targets.nav.left) > tolerance ||
    Math.abs(observed.nav.top - targets.nav.top) > tolerance
  ) {
    mismatches.push({
      scroller: "nav",
      expected: targets.nav,
      actual: { left: observed.nav.left, top: observed.nav.top },
    });
  }

  if (observed.content === null) {
    mismatches.push({ scroller: "content", expected: targets.content, actual: null });
  } else if (
    Math.abs(observed.content.left - targets.content.left) > tolerance ||
    Math.abs(observed.content.top - targets.content.top) > tolerance
  ) {
    mismatches.push({
      scroller: "content",
      expected: targets.content,
      actual: { left: observed.content.left, top: observed.content.top },
    });
  }

  return mismatches;
}

/** Formats a diagnostic error naming route, viewport, expected targets, and observed offsets. */
export function formatScrollFailure(params: {
  readonly route: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly targets: ResolvedScrollTargets;
  readonly observed: ObservedScrollPositions;
  readonly mismatches: readonly ScrollMismatch[];
  readonly stableFrames: number;
  readonly maxFrames: number;
}): string {
  const fmt = (val: ObservedScroll | ScrollTarget | null): string =>
    val === null ? "missing/hidden" : `left=${val.left}, top=${val.top}`;
  const details =
    params.mismatches.length > 0
      ? params.mismatches
          .map((m) => `${m.scroller} expected (${fmt(m.expected)}), observed (${fmt(m.actual)})`)
          .join("; ")
      : "scroll offsets oscillated across frames before settling";
  return (
    `Visual capture scroll did not stay settled for ${params.stableFrames} consecutive animation frames ` +
    `(checked ${params.maxFrames}) on route "${params.route}" @ ${params.viewport.width}x${params.viewport.height}: ` +
    `${details}. ` +
    `Observed nav=(${fmt(params.observed.nav)}), content=(${fmt(params.observed.content)}).`
  );
}

/**
 * Sets the navigation scroller and document/main content scroller independently to their
 * expected offsets (defaulting to `0, 0`), then verifies both remain at their targets across
 * consecutive animation frames immediately before screenshot capture.
 *
 * Intentionally does NOT reset nested scrollers, preserving timeline scroll-to-now and chat
 * message positioning.
 */
export async function prepareVisualCapture(
  page: Page,
  options: PrepareVisualCaptureOptions
): Promise<ObservedScrollPositions> {
  const targets = resolveScrollTargets(options);
  const stableFrames = options.stableFrames ?? 2;
  const maxFrames = options.maxFrames ?? 10;

  const result = await page.evaluate(
    async ({ targets: t, stableFrames: required, maxFrames: limit }) => {
      const isVisible = (el: Element): boolean => {
        const style = getComputedStyle(el);
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          el.getClientRects().length > 0
        );
      };
      const hasScrollOverflow = (el: Element): boolean => {
        const style = getComputedStyle(el);
        return (
          style.overflowY === "auto" ||
          style.overflowY === "scroll" ||
          style.overflowX === "auto" ||
          style.overflowX === "scroll"
        );
      };

      const findNavScroller = (): Element | null => {
        // There are multiple <nav> landmarks outside <main> (e.g. Global navigation in the top
        // bar above Dashboard navigation in the sidebar). Scan all of them for an actual scroll
        // container (overflow: auto|scroll), never a visible/hidden box whose text overhangs slightly.
        const navs = Array.from(document.querySelectorAll("nav")).filter(
          (nav) => !nav.closest("main") && isVisible(nav)
        );
        for (const nav of navs) {
          if (hasScrollOverflow(nav)) return nav;
          for (const child of nav.querySelectorAll("*")) {
            if (isVisible(child) && hasScrollOverflow(child)) return child;
          }
        }
        return null;
      };

      const findContentScroller = (): Element | null => {
        const main = document.querySelector("main#main-content");
        if (main && isVisible(main) && hasScrollOverflow(main)) return main;
        return document.scrollingElement ?? document.documentElement;
      };

      const read = (el: Element | null) =>
        el === null
          ? null
          : {
              left: el.scrollLeft,
              top: el.scrollTop,
              scrollWidth: el.scrollWidth,
              scrollHeight: el.scrollHeight,
            };

      const apply = (el: Element | null, target: { left: number; top: number }) => {
        if (!el) return;
        const isDoc = el === document.scrollingElement || el === document.documentElement;
        if (isDoc) {
          window.scrollTo({ left: target.left, top: target.top, behavior: "instant" });
        } else if (typeof el.scrollTo === "function") {
          el.scrollTo({ left: target.left, top: target.top, behavior: "instant" });
        } else {
          el.scrollLeft = target.left;
          el.scrollTop = target.top;
        }
      };

      const matches = (
        obs: { left: number; top: number } | null,
        target: { left: number; top: number },
        allowNullAtZero: boolean
      ) => {
        if (obs === null) return allowNullAtZero && target.left === 0 && target.top === 0;
        return obs.left === target.left && obs.top === target.top;
      };

      const navEl = findNavScroller();
      const contentEl = findContentScroller();

      // Set both scrollers independently once, then verify they hold across consecutive frames.
      apply(navEl, t.nav);
      apply(contentEl, t.content);

      const nextFrame = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      let consecutive = 0;
      let frames = 0;
      let lastObserved = { nav: read(navEl), content: read(contentEl) };

      while (frames < limit) {
        await nextFrame();
        frames += 1;
        lastObserved = { nav: read(navEl), content: read(contentEl) };
        if (
          matches(lastObserved.nav, t.nav, true) &&
          matches(lastObserved.content, t.content, false)
        ) {
          consecutive += 1;
          if (consecutive >= required) {
            return { observed: lastObserved, frames, ok: true };
          }
        } else {
          consecutive = 0;
        }
      }

      return { observed: lastObserved, frames, ok: false };
    },
    { targets, stableFrames, maxFrames }
  );

  const mismatches = checkScrollPositions(result.observed, targets);
  if (!result.ok || mismatches.length > 0) {
    throw new Error(
      formatScrollFailure({
        route: options.route,
        viewport: options.viewport,
        targets,
        observed: result.observed,
        mismatches,
        stableFrames,
        maxFrames: result.frames,
      })
    );
  }

  return result.observed;
}

/** Frozen copy of Google Fonts stylesheet and latin woff2 files, shared by visual specs. */
const FONT_DIR = new URL("../fixtures/visual/fonts/", import.meta.url);
const FONT_CSS = readFileSync(new URL("fonts.css", FONT_DIR), "utf8");
const FONT_FILES: Record<string, Buffer> = Object.fromEntries(
  readdirSync(FONT_DIR)
    .filter((name) => name.endsWith(".woff2"))
    .map((name) => [name, readFileSync(new URL(name, FONT_DIR))])
);

const isFontRequest = (url: URL) =>
  url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";

/** Routes Google Fonts requests to frozen local copies in `e2e/fixtures/visual/fonts/`. */
export async function routeFrozenFonts(
  page: Page,
  onMissing?: (route: Route, url: URL) => Promise<void>
): Promise<void> {
  await page.route(isFontRequest, (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "fonts.googleapis.com") {
      return route.fulfill({ status: 200, contentType: "text/css", body: FONT_CSS });
    }
    const font = FONT_FILES[url.pathname.split("/").pop() ?? ""];
    if (font !== undefined) {
      return route.fulfill({ status: 200, contentType: "font/woff2", body: font });
    }
    if (onMissing) return onMissing(route, url);
    return route.abort();
  });
}
