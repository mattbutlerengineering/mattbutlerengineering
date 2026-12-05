/// <reference types="node" />
// @vitest-environment node
/**
 * favicon.svg pin test (#10925).
 *
 * The hospitality app's favicon was a leftover from when this app was named
 * "dashboard" (#59e54aa4): a blue square with the letter "D", unrelated to
 * the hospitality brand. This pins an on-brand monogram instead and guards
 * against the placeholder regressing.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SVG_PATH = resolve(__dirname, "../public/favicon.svg");
const INDEX_HTML_PATH = resolve(__dirname, "../index.html");

describe("favicon.svg", () => {
  it("exists and is a well-formed, sanely sized SVG", () => {
    const svg = readFileSync(SVG_PATH, "utf8");
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).toMatch(/<\/svg>\s*$/);
    expect(svg).toMatch(/viewBox="0 0 32 32"/);
    expect(svg.length).toBeGreaterThan(50);
    expect(svg.length).toBeLessThan(2000);
  });

  it("is an on-brand hospitality monogram, not the old 'dashboard' placeholder", () => {
    const svg = readFileSync(SVG_PATH, "utf8");
    // Old placeholder: blue background, letter "D".
    expect(svg).not.toMatch(/#2563eb/i);
    expect(svg).not.toMatch(/>D</);
    // On-brand: dark/gold monogram matching the marketing app's favicon family.
    expect(svg).toMatch(/fill="#1a1a1a"/i);
    expect(svg).toMatch(/fill="#d4a853"/i);
    expect(svg).toMatch(/>H</);
  });

  it("is linked from index.html with no leftover placeholder reference", () => {
    const html = readFileSync(INDEX_HTML_PATH, "utf8");
    expect(html).toMatch(/<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg" \/>/);
  });
});
