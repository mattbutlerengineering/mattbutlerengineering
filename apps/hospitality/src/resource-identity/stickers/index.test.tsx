import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CONCEPT_IDS, RESOURCE_IDS, STICKER_IDS } from "../registry.js";
import { STICKERS, STICKER_GRID, tone } from "./index.js";

describe("resource and concept stickers", () => {
  const markup = STICKER_IDS.map((id) => renderToStaticMarkup(<svg>{STICKERS[id]()}</svg>));

  it("draws on a 48 unit grid", () => {
    expect(STICKER_GRID).toBe(48);
  });

  it("covers the 21 resources and the 12 concepts with no sticker before ADR-071", () => {
    expect(RESOURCE_IDS).toHaveLength(21);
    expect(CONCEPT_IDS).toHaveLength(12);
    expect([...STICKER_IDS].sort()).toEqual([...RESOURCE_IDS, ...CONCEPT_IDS].sort());
  });

  it("has a drawing for every resource and every concept", () => {
    expect(Object.keys(STICKERS).sort()).toEqual([...STICKER_IDS].sort());
    for (const svg of markup) expect(svg).toMatch(/<(?:path|rect|circle)\b/);
  });

  it("gives every resource and every concept a different drawing", () => {
    expect(new Set(markup).size).toBe(STICKER_IDS.length);
  });

  it("takes every colour from a class, never a literal", () => {
    for (const svg of markup) {
      const paints = [...svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((match) => match[1]);
      for (const paint of paints) expect(paint).toBe("none");
      expect(svg).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });

  it("draws timeline as a distinct tape chart with booking bars and a red now-marker", () => {
    const render = (id: (typeof STICKER_IDS)[number]) =>
      renderToStaticMarkup(<svg>{STICKERS[id]()}</svg>);
    const timeline = render("timeline");

    for (const other of ["availability", "reservation", "waitlist"] as const) {
      expect(timeline).not.toBe(render(other));
    }

    // Time-header strip (own), neon booking bar rects, and red playhead cap path
    expect(timeline).toContain(`class="${tone("own")}"`);
    for (const barTone of ["green", "blue", "orange"] as const) {
      expect(timeline).toContain(`<rect class="${tone(barTone, "thin")}"`);
    }
    expect(timeline).toContain(`<path class="${tone("red")}"`);
    expect(timeline).toContain(`<path class="${tone("line")}"`);
  });

  it("draws chat with an agentic 4-point spark motif inside a speech bubble", () => {
    const chat = renderToStaticMarkup(<svg>{STICKERS.chat()}</svg>);
    expect(chat).toContain(`class="${tone("own")}"`);
    expect(chat).toContain(`class="${tone("orange", "thin")}"`);
    // Curved 4-point sparks use quadratic Beziers (Q) instead of three plain dots.
    expect(chat).toMatch(/Q[\d.\s,-]+/);
    expect(chat).not.toContain("<circle");
  });
});
