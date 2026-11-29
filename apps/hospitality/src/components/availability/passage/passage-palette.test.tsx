import { describe, expect, it } from "vitest";
import { parseCssColor, readPassagePalette } from "./passage-palette";

const FALLBACK = [0.1, 0.2, 0.3] as const;

describe("passage palette", () => {
  it("parses the spellings Rialto tokens use", () => {
    expect(parseCssColor("#fff", FALLBACK)).toEqual([1, 1, 1]);
    expect(parseCssColor("#ff000080", FALLBACK)[0]).toBe(1);
    expect(parseCssColor("rgb(255 0 0 / 0.9)", FALLBACK)).toEqual([1, 0, 0]);
  });

  it("falls back for a missing token instead of painting black", () => {
    expect(parseCssColor("", FALLBACK)).toEqual(FALLBACK);
    expect(parseCssColor("color-mix(in srgb, red, blue)", FALLBACK)).toEqual(FALLBACK);
  });

  it("re-reads live tokens off the element, so a theme flip repaints", () => {
    const el = document.createElement("div");
    document.body.append(el);
    el.style.setProperty("--rialto-accent", "#00ff00");
    expect(readPassagePalette(el).accent).toEqual([0, 1, 0]);
    el.style.setProperty("--rialto-accent", "#0000ff");
    expect(readPassagePalette(el).accent).toEqual([0, 0, 1]);
    el.remove();
  });
});
