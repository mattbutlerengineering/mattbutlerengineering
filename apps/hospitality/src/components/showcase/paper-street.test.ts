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

  it("times every motion from duration tokens, so reduced motion zeroes it (ADR-058)", () => {
    const css = readFileSync(join(HERE, "paper-street.module.css"), "utf8");
    // A literal time (0.6s, 300ms) would survive the reduced-motion adapter.
    expect(css).not.toMatch(/(?<![\w.-])\d*\.?\d+m?s\b/);
    expect(css).not.toMatch(/prefers-reduced-motion/);
  });

  it("ends every loop on its own within 5s, so it needs no pause control (WCAG 2.2.2)", () => {
    const css = readFileSync(join(HERE, "paper-street.module.css"), "utf8");
    const tokens = readFileSync(
      join(HERE, "../../../../../packages/rialto/src/tokens/shadows.css"),
      "utf8"
    );
    const seconds = (name: string) =>
      Number(new RegExp(`--rialto-duration-${name}:\\s*([\\d.]+)s`).exec(tokens)?.[1]);
    const lines = css.split("\n").filter((line) => /^\s*animation:\s*[a-z]/.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      if (/animation:\s*none/.test(line)) continue;
      expect(line).not.toMatch(/infinite/);
      const token = /var\(--rialto-duration-([\w-]+)\)/.exec(line)?.[1];
      expect(token, line).toBeDefined();
      const factor = Number(/\*\s*([\d.]+)\)/.exec(line)?.[1] ?? 1);
      const iterations = Number(
        /\s(\d+)(?:\s+alternate)?\s+(?:both|forwards)/.exec(line)?.[1] ?? 1
      );
      expect(seconds(token ?? "") * factor * iterations, line).toBeLessThanOrEqual(5);
    }
  });

  it("draws the same street every time, so server and client agree", () => {
    expect(buildPaperStreet()).toEqual(layers);
  });

  it("has lights to switch on at night", () => {
    expect(shapes.some((shape) => shape.motion === "light")).toBe(true);
    expect(shapes.some((shape) => shape.tone === "neon")).toBe(true);
  });
});
