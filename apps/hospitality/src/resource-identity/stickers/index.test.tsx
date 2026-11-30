import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RESOURCE_IDS } from "../registry.js";
import { STICKERS, STICKER_GRID } from "./index.js";

describe("resource stickers", () => {
  const markup = RESOURCE_IDS.map((id) => renderToStaticMarkup(<svg>{STICKERS[id]()}</svg>));

  it("draws on a 48 unit grid", () => {
    expect(STICKER_GRID).toBe(48);
  });

  it("has a drawing for every resource", () => {
    expect(Object.keys(STICKERS).sort()).toEqual([...RESOURCE_IDS].sort());
    for (const svg of markup) expect(svg).toMatch(/<(?:path|rect|circle)\b/);
  });

  it("gives every resource a different drawing", () => {
    expect(new Set(markup).size).toBe(RESOURCE_IDS.length);
  });

  it("takes every colour from a class, never a literal", () => {
    for (const svg of markup) {
      const paints = [...svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((match) => match[1]);
      for (const paint of paints) expect(paint).toBe("none");
      expect(svg).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });
});
