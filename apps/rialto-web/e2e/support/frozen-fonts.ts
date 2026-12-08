/**
 * Frozen copy of the Google Fonts stylesheet and font files for the visual suite (#11434).
 *
 * Loaded live, the fonts are an input that changes without a commit here. That this caused #11434
 * is inferred, not proven: Google published a new Bricolage Grotesque on 2026-12-07/08, about when
 * screenshots of unrelated PRs began to differ, but no run recorded which font files it received.
 *
 * `fonts.css` is what fonts.googleapis.com serves a Linux headless Chromium for the families in
 * index.html, with Bricolage Grotesque held at v9. Files are named `<family>-<version>-<file>`
 * after their fonts.gstatic.com path. Refresh them with the baselines, and only then.
 */
import type { Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const FONT_DIR = resolve(import.meta.dirname, "../fixtures/visual/fonts");

export const isFontRequest = (url: URL) =>
  url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";

export function frozenFontResponse(url: URL) {
  if (url.hostname === "fonts.googleapis.com") {
    return { contentType: "text/css", body: readFileSync(resolve(FONT_DIR, "fonts.css"), "utf8") };
  }
  const file = resolve(FONT_DIR, url.pathname.replace(/^\/s\//, "").replaceAll("/", "-"));
  if (!existsSync(file)) return undefined;
  return { contentType: "font/woff2", body: readFileSync(file) };
}

/**
 * Serves every Google Fonts request from the frozen copy. Returns the list of requests it had no
 * file for; they are aborted, and the caller must assert the list is empty.
 */
export async function routeFrozenFonts(page: Page): Promise<readonly string[]> {
  const missing: string[] = [];
  await page.route(isFontRequest, (route) => {
    const url = new URL(route.request().url());
    const response = frozenFontResponse(url);
    if (response) return route.fulfill(response);
    missing.push(url.href);
    return route.abort();
  });
  return missing;
}
