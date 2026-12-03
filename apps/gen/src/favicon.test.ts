/// <reference types="node" />
// @vitest-environment node
/**
 * favicon + apple-touch-icon pin test (#10925).
 *
 * index.html links /favicon.svg and /apple-touch-icon.svg, but neither
 * shipped in public/ — every browser and OS request for them 404s. This
 * pins real, on-brand SVG assets at both paths.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FAVICON_PATH = resolve(__dirname, "../public/favicon.svg");
const APPLE_TOUCH_ICON_PATH = resolve(__dirname, "../public/apple-touch-icon.svg");
const INDEX_HTML_PATH = resolve(__dirname, "../index.html");

describe("favicon.svg", () => {
  it("exists and is a well-formed, sanely sized SVG", () => {
    const svg = readFileSync(FAVICON_PATH, "utf8");
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).toMatch(/<\/svg>\s*$/);
    expect(svg).toMatch(/viewBox="0 0 32 32"/);
    expect(svg).toMatch(/>G</);
    expect(svg.length).toBeGreaterThan(50);
    expect(svg.length).toBeLessThan(2000);
  });

  it("is linked from index.html", () => {
    const html = readFileSync(INDEX_HTML_PATH, "utf8");
    expect(html).toMatch(/<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg" \/>/);
  });
});

describe("apple-touch-icon.svg", () => {
  it("exists and is a well-formed, sanely sized SVG", () => {
    const svg = readFileSync(APPLE_TOUCH_ICON_PATH, "utf8");
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).toMatch(/<\/svg>\s*$/);
    expect(svg).toMatch(/viewBox="0 0 180 180"/);
    expect(svg).toMatch(/>G</);
    expect(svg.length).toBeGreaterThan(50);
    expect(svg.length).toBeLessThan(2000);
  });

  it("is linked from index.html", () => {
    const html = readFileSync(INDEX_HTML_PATH, "utf8");
    expect(html).toMatch(/<link rel="apple-touch-icon" href="\/apple-touch-icon\.svg" \/>/);
  });
});
