import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Restyle batch 1 (#10523): status and label components read semantic tokens,
 * never literal colours, and neutral/info surfaces speak plum on hover/accent.
 */
const css = (name: string): string =>
  readFileSync(resolve(__dirname, name, `${name}.module.css`), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    ""
  );

const body = (source: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(source);
  if (!m) throw new Error(`Rule not found: ${selector}`);
  return m[1] as string;
};

describe("status and label components use tokens, not literal colours", () => {
  for (const name of ["Badge", "Tag", "StatusLED", "Alert", "Banner"]) {
    it(`${name}.module.css has no rgb()/hex literals`, () => {
      expect(css(name)).not.toMatch(/rgb\(|#[0-9a-fA-F]{3,8}\b/);
    });
  }
});

describe("plum is the hover and info voice", () => {
  it("interactive Tag hover fills with plum-muted", () => {
    expect(body(css("Tag"), ".interactive:hover")).toContain("var(--rialto-plum-muted)");
    expect(body(css("Tag"), ".interactive.accent:hover")).toContain("var(--rialto-plum-muted)");
  });
  it("Tag selected state stays gold", () => {
    expect(body(css("Tag"), ".selected")).toContain("var(--rialto-accent)");
  });
  it("Alert and Banner info take the plum accent", () => {
    for (const name of ["Alert", "Banner"]) {
      expect(body(css(name), ".info")).toContain("var(--rialto-plum)");
      expect(body(css(name), ".info .icon")).toContain("var(--rialto-plum)");
    }
  });
  it("Banner accent stays gold", () => {
    expect(body(css("Banner"), ".accent")).toContain("var(--rialto-accent)");
  });
});
