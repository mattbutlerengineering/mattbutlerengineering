import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { extractBrand } from "./extract-brand.js";

const fx = (name: string) =>
  readFileSync(new URL(`./__fixtures__/brand/${name}`, import.meta.url), "utf8");

describe("extractBrand", () => {
  it("ranks brand-named custom properties first and normalises rgb() to hex", () => {
    const out = extractBrand(fx("custom-props.html"), [fx("custom-props.css")]);
    const hexes = out.colors.map((c) => c.hex);
    expect(hexes[0]).toBe("#b3261e");
    expect(hexes[1]).toBe("#145aa0");
    expect(out.colors[0]?.source).toBe("css-variable");
  });

  it("reads theme-color, allow-listed Google Fonts and https logos", () => {
    const out = extractBrand(fx("theme-meta.html"), []);
    expect(out.colors[0]).toEqual({ hex: "#0a7f5a", source: "theme-color" });
    expect(out.fonts).toEqual(["Playfair Display", "Lato"]);
    expect(out.logos).toEqual([
      "https://cdn.example.com/touch.png",
      "https://cdn.example.com/og.jpg",
    ]);
  });

  it("ranks frequent saturated colours above near-white and near-grey ones", () => {
    const out = extractBrand(fx("frequent-colors.html"), []);
    const hexes = out.colors.map((c) => c.hex);
    expect(hexes[0]).toBe("#e07a1f");
    expect(hexes).toContain("#1466b8");
    expect(hexes.indexOf("#ffffff")).toBeGreaterThan(hexes.indexOf("#1466b8"));
    expect(hexes.indexOf("#888888")).toBeGreaterThan(hexes.indexOf("#1466b8"));
  });

  it("omits fonts off the allow-list and http logos", () => {
    const out = extractBrand(fx("unsafe-assets.html"), []);
    expect(out.fonts).toEqual(["Inter"]);
    expect(out.logos).toEqual([]);
  });

  it("expands 3-digit hex", () => {
    const out = extractBrand("<html></html>", [":root{--primary:#c30}"]);
    expect(out.colors[0]?.hex).toBe("#cc3300");
  });

  it("returns empty candidates, not an error, for a JS-rendered shell", () => {
    expect(extractBrand(fx("js-shell.html"), [])).toEqual({ colors: [], fonts: [], logos: [] });
  });

  it("ignores malformed percent-encoding in Google Fonts links without throwing", () => {
    const html = '<link href="https://fonts.googleapis.com/css2?family=Inter%ZZ&family=Lato">';
    expect(extractBrand(html, []).fonts).toEqual(["Lato"]);
  });

  it("normalises negative HSL hues to match their positive equivalent", () => {
    const neg = extractBrand("<html></html>", [":root{--primary:hsl(-30, 80%, 50%)}"]);
    const pos = extractBrand("<html></html>", [":root{--primary:hsl(330, 80%, 50%)}"]);
    expect(neg.colors[0]?.hex).toBe(pos.colors[0]?.hex);
  });

  it("ignores fully transparent rgba/hsla colors", () => {
    const css = ":root{--primary:rgba(255, 0, 0, 0);--accent:hsla(120, 100%, 50%, 0)}";
    expect(extractBrand("<html></html>", [css]).colors).toEqual([]);
  });
});

describe("extractBrand links as real sites write them (#14633)", () => {
  const fonts = (query: string) =>
    extractBrand(`<link rel="stylesheet" href="https://fonts.googleapis.com/${query}">`, []).fonts;

  it.each([
    "css2?family=Playfair+Display:wght@700&amp;family=Lato&amp;display=swap",
    "css2?family=Playfair+Display&#038;family=Lato",
    "css?family=Playfair+Display:400,700|Lato:400",
    "css?family=Playfair+Display%7CLato&amp;ver=6.1",
  ])("offers both fonts of %s", (query) => {
    expect(fonts(query)).toEqual(["Playfair Display", "Lato"]);
  });

  it("reads an escaped & in a logo address", () => {
    const html = `<meta property="og:image" content="https://cdn.test/logo.png?w=200&amp;h=80">`;
    expect(extractBrand(html, []).logos).toEqual(["https://cdn.test/logo.png?w=200&h=80"]);
  });
});

it("reads a style block after letters that change length in lower case", () => {
  const html = `<title>${"İ".repeat(20)}</title><STYLE>:root{--brand:#c0392b}</STYLE>`;
  expect(extractBrand(html, []).colors[0]).toEqual({ hex: "#c0392b", source: "css-variable" });
});

describe("extractBrand keeps what ordinary sites rely on (#14634)", () => {
  it.each([
    [".b{background-color:rgb(180 83 9/var(--tw-bg-opacity))}", "frequent"],
    [".b{color:rgb(180 83 9 / var(--tw-text-opacity, 1))}", "frequent"],
    [".b{color:rgba(180,83,9,var(--o))}", "frequent"],
    [":root{--color-primary:rgb(180 83 9 / var(--a,1))}", "css-variable"],
    [".btn--primary:hover{background:#b45309}", "css-variable"],
  ])("reads the colour in %s", (css, source) => {
    expect(extractBrand("", [css]).colors).toEqual([{ hex: "#b45309", source }]);
  });

  it("finds a font link after hundreds of meta tags, and one with < in an attribute", () => {
    const font = (family: string) =>
      `<link title="a < b" rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${family}">`;
    const html = '<meta itemprop="price" content="1">'.repeat(400) + font("Lato");
    expect(extractBrand(html, []).fonts).toEqual(["Lato"]);
  });
});

// The slow versions took 2 s to over a minute on these inputs, the fast one under 0.6 s. CI runs
// this with coverage on a shared machine, where the fast one has taken 2.7 s.
const QUICK_MS = process.env.CI ? 10_000 : 1500;
const QUICK_TIMEOUT_MS = 60_000;

it(
  "reads a site of a million different colours quickly",
  () => {
    const css = Array.from(
      { length: 1_000_000 },
      (_, i) => `#${((i * 7919) % 0xffffff).toString(16).padStart(6, "0")}`
    ).join("");
    const start = performance.now();
    expect(extractBrand("", [css]).colors).toHaveLength(8);
    expect(performance.now() - start).toBeLessThan(QUICK_MS);
  },
  QUICK_TIMEOUT_MS
);

describe("extractBrand on oddly formed pages (#14634)", () => {
  const LENGTH = 200_000;
  it.each([
    "-",
    "--brand",
    "--brand ",
    "<link ",
    "<meta a",
    "<style>",
    "rgb(",
    "hsl(1",
    '<link rel="',
    "<link a=",
  ])(
    "reads a page of repeated %j quickly",
    (part) => {
      const text = part.repeat(LENGTH / part.length);
      const start = performance.now();
      extractBrand(text, [text]);
      extractBrand(`<link ${text}>`, []);
      extractBrand(`<link ${text.replace(/[<>]/g, " ").slice(0, 1900)}>`.repeat(1000), []);
      expect(performance.now() - start).toBeLessThan(QUICK_MS);
    },
    QUICK_TIMEOUT_MS
  );
});

describe("extractBrand ignores text that only looks like a colour (#15789)", () => {
  it.each([
    ["a numeric character reference", "<p>it&#039;s the chef&#039;s table &#160;</p>"],
    ["a fragment link", `<a href="#add">Add</a><use xlink:href='#bed'/>`],
    ["a link to a page section", '<a href = "/menu#dad">Menu</a>'],
    ["unquoted links", "<a href=#add>A</a><a href=/menu#bed>B</a>"],
    ["a reference without its semicolon", "<p>chef&#039s table</p>"],
    ["link selectors in a style block", '<style>a[href="#add"],a[href^=#bed]{margin:0}</style>'],
  ])("offers no colour for %s", (_label, markup) => {
    const html = `<body>${markup}<div style="background:#b03a2e">x</div></body>`;
    expect(extractBrand(html, []).colors).toEqual([{ hex: "#b03a2e", source: "frequent" }]);
  });

  it("keeps a colour that follows an unclosed href quote in a script", () => {
    const html = `<script>s.split('href="')</script><div style='background:#b03a2e'></div><p class="y">`;
    expect(extractBrand(html, []).colors).toEqual([{ hex: "#b03a2e", source: "frequent" }]);
  });
});
