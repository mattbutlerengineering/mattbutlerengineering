import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPaperStreet, TONES, type PaperShape } from "./paper-street.js";

const HERE = dirname(fileURLToPath(import.meta.url));

function flatten(shapes: readonly PaperShape[]): PaperShape[] {
  return shapes.flatMap((shape) => [shape, ...flatten(shape.children ?? [])]);
}

const layers = buildPaperStreet();
const shapes = layers.flatMap((layer) => flatten(layer.shapes));

describe("buildPaperStreet", () => {
  it("stacks the street back to front, each layer nearer than the last", () => {
    expect(layers.length).toBeGreaterThanOrEqual(5);
    const depths = layers.map((layer) => layer.depth);
    expect(depths).toEqual([...depths].sort((a, b) => a - b));
  });

  it("never carries a colour of its own: paint comes from a tone", () => {
    for (const shape of shapes) {
      for (const attr of ["fill", "stroke", "stop-color", "color", "style"]) {
        const value = shape.attrs[attr];
        expect(value === undefined || value === "none", `${shape.tag} ${attr}=${value}`).toBe(true);
      }
      if (shape.tone !== undefined) expect(TONES, shape.tone).toContain(shape.tone);
    }
  });

  it("gives every tone a Rialto token in the stylesheet, and no raw colour", () => {
    const css = readFileSync(join(HERE, "paper-street.module.css"), "utf8");
    for (const tone of TONES) {
      const rule = new RegExp(`\\.${tone}\\s*\\{[^}]*var\\(--rialto-[\\w-]+\\)`);
      expect(css, tone).toMatch(rule);
    }
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/(?<![\w-])(?:rgba?|hsla?)\(/i);
  });

  it("draws the same street every time, so server and client agree", () => {
    expect(buildPaperStreet()).toEqual(layers);
  });

  it("has lights to switch on at night", () => {
    expect(shapes.some((shape) => shape.motion === "light")).toBe(true);
    expect(shapes.some((shape) => shape.tone === "neon")).toBe(true);
  });
});
