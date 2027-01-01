/**
 * ADR-090: every stylesheet under `apps` and `packages` takes its scales from `--rialto-*` tokens,
 * uses logical properties and switches layout at the ADR-050 widths. These cases pin what
 * `stylelint.config.js` rejects and what it must keep accepting.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import stylelint from "stylelint";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CONFIG = join(ROOT, "stylelint.config.js");
const MODULE = join(ROOT, "apps/marketing/src/pages/Fixture.module.css");

async function warnings(code, codeFilename = MODULE) {
  const { results } = await stylelint.lint({ code, codeFilename, configFile: CONFIG, cwd: ROOT });
  return results.flatMap((result) => [...result.warnings, ...result.invalidOptionWarnings]);
}

const rulesFor = async (declarations) =>
  (await warnings(`.a { ${declarations} }`)).map((warning) => warning.rule);

describe("dividers (ADR-096)", () => {
  it.each([
    "border-block-end: 1px solid var(--rialto-border);",
    "border-inline-start: 2px solid var(--rialto-border);",
    "border-bottom-color: var(--rialto-border);",
  ])("rejects %s", async (declaration) => {
    const found = await warnings(`.a { ${declaration} }`);
    expect(found.map(({ text }) => text).join()).toContain("--rialto-border-subtle");
  });

  it.each([
    "border-block-end: 1px solid var(--rialto-border-subtle);",
    "border-block-end: 1px solid var(--rialto-border-strong);",
    "border: 1px solid var(--rialto-border);",
  ])("accepts %s", async (declaration) => {
    expect(await rulesFor(declaration)).toEqual([]);
  });
});

describe("gold text (ADR-093)", () => {
  it.each(["color: var(--rialto-accent);", "color: var(--rialto-accent-hover);"])(
    "rejects %s",
    async (declaration) => {
      const found = await warnings(`.a { ${declaration} }`);
      expect(found.map(({ text }) => text).join()).toContain("ADR-093");
    }
  );

  it.each([
    "background: var(--rialto-accent);",
    "border-color: var(--rialto-accent);",
    "color: var(--rialto-accent-foreground);",
    "color: color-mix(in srgb, var(--rialto-accent) 70%, var(--rialto-text-primary));",
  ])("accepts %s", async (declaration) => {
    expect(await rulesFor(declaration)).toEqual([]);
  });
});

describe("color tokens", () => {
  it.each([
    "color: #fff;",
    "color: white;",
    "background: rgb(0 0 0 / 0.5);",
    "color: hsl(0 0% 0%);",
    "color: oklch(0.5 0.1 90);",
    "color: var(--rialto-text-primary, #000);",
    "--brand: #123456;",
    "color: Rgba(0, 0, 0, 0.5);",
    "color: HSL(0 0% 0%);",
    "color: hwb(0 0% 0%);",
    "color: lab(50% 0 0);",
    "color: color(srgb 1 0 0);",
    `background: url("data:image/svg+xml;utf8,<svg fill='#ff0000'/>");`,
  ])("rejects %s", async (declaration) => {
    expect(await rulesFor(declaration)).not.toEqual([]);
  });

  it.each([
    "color: var(--rialto-text-primary);",
    "color: transparent;",
    "color: currentColor;",
    "background: color-mix(in srgb, var(--rialto-accent) 10%, transparent);",
  ])("accepts %s", async (declaration) => {
    expect(await rulesFor(declaration)).toEqual([]);
  });
});

describe("scale tokens", () => {
  it.each([
    "padding: 4px;",
    "PADDING: 4px;",
    "padding: 4PX;",
    "Z-INDEX: 10;",
    "Font-Size: 14px;",
    "grid-gap: 8px;",
    "font: 600 14px/1.2 sans-serif;",
    "Transition: color 1S;",
    "-webkit-transition: color 1s;",
    "transition: ALL var(--rialto-duration-fast);",
    "margin-block-start: 0.5rem;",
    "gap: 2em;",
    "margin: -4px;",
    "padding: var(--rialto-space-sm) 4px;",
    "font-size: 14px;",
    "font-size: 0.9rem;",
    "border-radius: 8px;",
    "border-radius: var(--rialto-radius-soft) 4px;",
    "z-index: 10;",
    "font-weight: 600;",
    "font-family: monospace;",
    "letter-spacing: 0.05em;",
    "transition: color 0.15s;",
    "transition-duration: 200ms;",
    "transition-delay: .2s;",
    "transition: all var(--rialto-duration-fast);",
    "animation-timing-function: cubic-bezier(0.4, 0, 0.6, 1);",
  ])("rejects %s", async (declaration) => {
    expect(await rulesFor(declaration)).not.toEqual([]);
  });

  it.each([
    "padding: 0;",
    "margin: -1px;",
    "padding: 1px var(--rialto-space-sm);",
    "margin: 0 auto;",
    "gap: calc(var(--rialto-space-2xs) * 1.5);",
    "padding: var(--rialto-space-md, 16px);",
    "font-size: var(--rialto-text-sm);",
    "font-size: inherit;",
    "font-size: calc(var(--rialto-text-sm) * 1.2);",
    "border-radius: 50%;",
    "border-radius: 100%;",
    "border-radius: var(--rialto-radius-soft) var(--rialto-radius-soft) 0 0;",
    "border-radius: inherit;",
    "z-index: auto;",
    "z-index: 0;",
    "z-index: var(--rialto-z-modal);",
    "z-index: calc(var(--rialto-z-local) + 1);",
    "font-weight: var(--rialto-weight-medium);",
    "font-weight: inherit;",
    "font-family: var(--rialto-font-sans);",
    "font: inherit;",
    "filter: url(#grain);",
    "letter-spacing: 0;",
    "letter-spacing: normal;",
    "transition: color var(--rialto-duration-fast) var(--rialto-ease-precision);",
    "transition: none;",
    "width: 320px;",
    "animation: pulse 1.5s infinite;",
  ])("accepts %s", async (declaration) => {
    expect(await rulesFor(declaration)).toEqual([]);
  });
});

describe("logical properties", () => {
  it.each([
    "margin-left: 0;",
    "padding-right: 0;",
    "border-left: none;",
    "left: 0;",
    "right: 0;",
    "text-align: left;",
    "text-align: right;",
  ])("rejects %s", async (declaration) => {
    expect(await rulesFor(declaration)).not.toEqual([]);
  });

  it.each([
    "margin-inline-start: 0;",
    "inset-inline-end: 0;",
    "text-align: start;",
    "width: 100%;",
    "max-height: 100%;",
    "top: 0;",
    "margin-bottom: 0;",
    "border-top: none;",
    "overflow-x: hidden;",
    "transform-origin: left center;",
    "vertical-align: top;",
    "resize: vertical;",
  ])("accepts %s", async (declaration) => {
    expect(await rulesFor(declaration)).toEqual([]);
  });
});

describe("breakpoints", () => {
  const media = async (query) => warnings(`@media (${query}) { .a { padding: 0; } }`);

  it.each(["max-width: 700px", "min-width: 720px", "max-width: 48rem", "max-width: 640px"])(
    "rejects %s",
    async (query) => {
      expect(await media(query)).not.toEqual([]);
    }
  );

  it.each(["width <= 700px", "width >= 48rem", "400px <= width <= 700px", "MAX-WIDTH: 700px"])(
    "rejects %s",
    async (query) => {
      expect(await media(query)).not.toEqual([]);
    }
  );

  it("accepts every width in the hospitality BREAKPOINTS table", async () => {
    const source = readFileSync(join(ROOT, "apps/hospitality/src/breakpoints.ts"), "utf8");
    const edges = [...source.matchAll(/\{ max: (\d+), min: (\d+) \}/g)];
    expect(edges).toHaveLength(3);
    for (const [, max, min] of edges) {
      expect(await media(`max-width: ${max}px`)).toEqual([]);
      expect(await media(`min-width: ${min}px`)).toEqual([]);
    }
  });

  it("leaves container queries and preference queries alone", async () => {
    expect(await warnings("@container (max-width: 480px) { .a { padding: 0; } }")).toEqual([]);
    expect(await media("prefers-reduced-motion: reduce")).toEqual([]);
  });
});

describe("exceptions and scope", () => {
  const disabled = (comment) => `.a {\n  ${comment}\n  z-index: 10000;\n}`;

  it("accepts a disable comment that says why", async () => {
    const code = disabled(
      "/* stylelint-disable-next-line declaration-property-value-allowed-list -- clears Dialog */"
    );
    expect(await warnings(code)).toEqual([]);
  });

  it("rejects a disable comment with no reason", async () => {
    const code = disabled(
      "/* stylelint-disable-next-line declaration-property-value-allowed-list */"
    );
    expect(await warnings(code)).not.toEqual([]);
  });

  it("rejects a disable comment that suppresses nothing", async () => {
    const code = ".a {\n  /* stylelint-disable-next-line color-no-hex -- none */\n  padding: 0;\n}";
    expect(await warnings(code)).not.toEqual([]);
  });

  it("does not lint the token sheets that define the values", async () => {
    const tokens = join(ROOT, "packages/rialto/src/tokens/colors.css");
    expect(await warnings(".a { color: #fff; }", tokens)).toEqual([]);
  });

  it("names the token family in the message", async () => {
    const [warning] = await warnings(".a { padding: 4px; }");
    expect(warning.text).toContain("--rialto-space-*");
  });
});
