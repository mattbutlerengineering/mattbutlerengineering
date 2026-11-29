import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Restyle batch 5 (#10527): navigation. Hover and active-row tints are
 * plum-muted; the active indicator stays gold; CommandPalette has no literal
 * colours.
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

describe("navigation components use tokens, not literal colours", () => {
  for (const name of ["Sidebar", "CommandPalette", "Breadcrumb"]) {
    it(`${name}.module.css has no rgb()/hex literals`, () => {
      expect(css(name)).not.toMatch(/rgb\(|#[0-9a-fA-F]{3,8}\b/);
    });
  }
});

describe("hover and active tints are plum-muted", () => {
  it("Sidebar item hover and active row", () => {
    const source = css("Sidebar");
    expect(body(source, ".item:hover")).toContain("var(--rialto-plum-muted)");
    expect(body(source, ".itemActive")).toContain("var(--rialto-plum-muted)");
    expect(body(source, ".itemActive:hover")).toContain("var(--rialto-plum-muted)");
  });

  it("Sidebar active indicator stays gold", () => {
    expect(body(css("Sidebar"), ".itemActive")).toContain("var(--rialto-accent)");
  });

  it("Breadcrumb link hover", () => {
    expect(body(css("Breadcrumb"), ".link:hover")).toContain("var(--rialto-plum-muted)");
  });

  it("CommandPalette item hover and active", () => {
    const source = css("CommandPalette");
    expect(body(source, ".item:hover")).toContain("var(--rialto-plum-muted)");
    expect(body(source, '.item[data-active="true"]')).toContain("var(--rialto-plum-muted)");
  });

  it("CommandPalette shadows use the overlay token", () => {
    expect(body(css("CommandPalette"), ".panel")).toContain("var(--rialto-overlay)");
  });
});
