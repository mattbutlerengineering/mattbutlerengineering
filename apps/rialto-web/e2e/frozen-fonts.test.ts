/**
 * The visual suite must not read live Google Fonts (#11434): Google changes what
 * it serves without a commit here, and the screenshots change with it.
 */
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { frozenFontResponse, isFontRequest, routeFrozenFonts } from "./support/frozen-fonts";

const here = import.meta.dirname;
const read = (path: string) => readFileSync(resolve(here, path), "utf8");

const fontCss = read("fixtures/visual/fonts/fonts.css");

/** Every stylesheet URL the harness asks Google Fonts for. */
const requestedStylesheets = [
  read("../index.html"),
  read("../../../packages/rialto/src/styles/global.css"),
].flatMap((source) => source.match(/https:\/\/fonts\.googleapis\.com\/css2\?[^"]+/g) ?? []);

const requestedSpecs = requestedStylesheets.flatMap((url) =>
  new URL(url).searchParams.getAll("family")
);
const requestedFamilies = requestedSpecs.map((spec) => spec.split(":")[0]);

/** The `family:axis` specs `fonts.css` was captured for. Change them only with a new capture. */
const FROZEN_SPECS = [
  "Bricolage Grotesque:opsz,wght@12..96,300;12..96,400;12..96,500",
  "DM Mono:wght@300;400",
  "DM Sans:ital,opsz,wght@0,9..40,300;0,9..40,400;0,9..40,500;1,9..40,300;1,9..40,400",
];

/** Runs `routeFrozenFonts` against a stand-in page and replays one request through its handler. */
async function requestThroughRoute(url: string) {
  const outcome = { fulfilled: 0, aborted: 0 };
  let handler: (route: unknown) => unknown = () => undefined;
  const page = {
    route: async (_matcher: unknown, registered: typeof handler) => {
      handler = registered;
    },
  };
  const missing = await routeFrozenFonts(page as unknown as Page);
  await handler({
    request: () => ({ url: () => url }),
    fulfill: async () => {
      outcome.fulfilled += 1;
    },
    abort: async () => {
      outcome.aborted += 1;
    },
  });
  return { ...outcome, missing };
}

describe("frozen fonts for the visual suite", () => {
  it("claims both Google Fonts hosts and nothing else", () => {
    expect(isFontRequest(new URL("https://fonts.googleapis.com/css2?family=DM+Mono"))).toBe(true);
    expect(isFontRequest(new URL("https://fonts.gstatic.com/s/dmmono/v16/a.woff2"))).toBe(true);
    expect(isFontRequest(new URL("http://localhost:5173/rialto/"))).toBe(false);
  });

  it("answers every stylesheet request with the frozen stylesheet", () => {
    expect(requestedStylesheets.length).toBeGreaterThan(0);
    for (const url of requestedStylesheets) {
      expect(frozenFontResponse(new URL(url))).toEqual({
        contentType: "text/css",
        body: fontCss,
      });
    }
  });

  it("declares every family the harness requests", () => {
    for (const family of new Set(requestedFamilies)) {
      expect(fontCss).toContain(`font-family: "${family}"`);
    }
  });

  // The frozen stylesheet answers any URL, so a new weight or axis would fall back unnoticed.
  it("is asked for exactly the family:axis specs it was captured for", () => {
    expect([...new Set(requestedSpecs)].sort()).toEqual(FROZEN_SPECS);
  });

  it("fulfils a request it holds a copy for and records nothing", async () => {
    const result = await requestThroughRoute(requestedStylesheets[0] ?? "");
    expect(result).toEqual({ fulfilled: 1, aborted: 0, missing: [] });
  });

  it("aborts and records a request it has no copy for", async () => {
    const url = "https://fonts.gstatic.com/s/dmsans/v999/none.woff2";
    const result = await requestThroughRoute(url);
    expect(result).toEqual({ fulfilled: 0, aborted: 1, missing: [url] });
  });

  it("fails a visual test that made a request with no copy", () => {
    const spec = read("visual.spec.ts");
    expect(spec).toMatch(
      /test\.afterEach\(\(\) => \{\s*expect\(missingFonts, [^)]*\)\.toEqual\(\[\]\);/
    );
  });

  it("has a vendored WOFF2 for every font file the stylesheet names", () => {
    const urls = new Set(fontCss.match(/https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2/g));
    expect(urls.size).toBeGreaterThan(0);
    for (const url of urls) {
      const response = frozenFontResponse(new URL(url));
      expect(response?.contentType).toBe("font/woff2");
      expect((response?.body as Buffer).subarray(0, 4).toString()).toBe("wOF2");
    }
  });

  it("refuses a font file it does not hold, including another version of one it does", () => {
    const [held] = fontCss.match(/https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2/) ?? [""];
    const otherVersion = held.replace(/\/v\d+\//, "/v999/");
    expect(frozenFontResponse(new URL(otherVersion))).toBeUndefined();
  });

  it("is routed before the visual spec's first navigation", () => {
    const spec = read("visual.spec.ts");
    const routed = spec.indexOf("routeFrozenFonts(page)");
    expect(routed).toBeGreaterThan(-1);
    expect(routed).toBeLessThan(spec.indexOf("page.goto("));
  });
});
