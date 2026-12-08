/**
 * The visual suite must not read live Google Fonts (#11434): Google changes what
 * it serves without a commit here, and the screenshots change with it.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { frozenFontResponse, isFontRequest } from "./support/frozen-fonts";

const here = import.meta.dirname;
const read = (path: string) => readFileSync(resolve(here, path), "utf8");

const fontCss = read("fixtures/visual/fonts/fonts.css");

/** Every stylesheet URL the harness asks Google Fonts for. */
const requestedStylesheets = [
  read("../index.html"),
  read("../../../packages/rialto/src/styles/global.css"),
].flatMap((source) => source.match(/https:\/\/fonts\.googleapis\.com\/css2\?[^"]+/g) ?? []);

const requestedFamilies = requestedStylesheets.flatMap((url) =>
  new URL(url).searchParams.getAll("family").map((spec) => spec.split(":")[0])
);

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
