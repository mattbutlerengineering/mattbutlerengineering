/// <reference types="node" />
// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EMPTY_ILLUSTRATION_IDS } from "./empty-illustration-ids";
import { emptyIllustrationIds } from "./empty-illustrations";

const dir = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(dir, "empty-illustrations.tsx"), "utf8");
const css = readFileSync(join(dir, "empty-illustrations.module.css"), "utf8");

const MAX_SET_BYTES = 80 * 1024;
const MAX_ONE_BYTES = 8 * 1024;

describe("empty-state illustrations (ADR-109)", () => {
  it("draws every registered id and no extras", () => {
    expect(emptyIllustrationIds().slice().sort()).toEqual(
      [...EMPTY_ILLUSTRATION_IDS].slice().sort()
    );
  });

  it("keeps the set and each drawing under the size budget", () => {
    expect(Buffer.byteLength(source, "utf8")).toBeLessThanOrEqual(MAX_SET_BYTES);
    for (const id of EMPTY_ILLUSTRATION_IDS) {
      const start =
        source.indexOf(`  ${id}:`) >= 0 ? source.indexOf(`  ${id}:`) : source.indexOf(`  "${id}":`);
      expect(start, id).toBeGreaterThan(-1);
      const next = EMPTY_ILLUSTRATION_IDS.map((other) => {
        const at =
          source.indexOf(`  ${other}:`) >= 0
            ? source.indexOf(`  ${other}:`)
            : source.indexOf(`  "${other}":`);
        return at > start ? at : Number.POSITIVE_INFINITY;
      }).reduce(
        (min, at) => Math.min(min, at),
        source.indexOf("export function EmptyIllustration")
      );
      const drawing = source.slice(start, next);
      expect(Buffer.byteLength(drawing, "utf8"), id).toBeLessThanOrEqual(MAX_ONE_BYTES);
    }
  });

  it("paints from tokens and draws no text", () => {
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(source).not.toMatch(/fill="(?!none)/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(source).not.toMatch(/<text[\s>]/);
  });

  it("ends illustration motion within 5 seconds and uses duration tokens", () => {
    expect(css).toMatch(/--rialto-duration-scene/);
    expect(css).not.toMatch(/infinite/);
    expect(css).not.toMatch(/prefers-reduced-motion/);
    expect(css).toMatch(/empty-bob[\s\S]*\s2 both/);
  });
});
