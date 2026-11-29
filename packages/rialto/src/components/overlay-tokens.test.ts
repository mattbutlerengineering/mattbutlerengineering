import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Restyle batch 3 (#10525): overlays. Menu item hover/highlight is plum-muted
 * like Select options; Drawer and Popover carry no literal colours.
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

describe("overlays use tokens, not literal colours", () => {
  for (const name of ["Drawer", "Popover", "DropdownMenu"]) {
    it(`${name}.module.css has no rgb()/hex literals`, () => {
      expect(css(name)).not.toMatch(/rgb\(|#[0-9a-fA-F]{3,8}\b/);
    });
  }
});

describe("Drawer shadows stay dark in both themes", () => {
  it("uses the overlay token, never the theme-flipping text colour", () => {
    const source = css("Drawer");
    expect(source).toContain("var(--rialto-overlay)");
    expect(source).not.toContain("--rialto-text-primary) 15%");
  });
});

describe("DropdownMenu highlight is plum-muted", () => {
  it("hover, focus and active items use plum-muted", () => {
    const source = css("DropdownMenu");
    expect(body(source, ".item:hover,\n.item:focus-visible")).toContain("var(--rialto-plum-muted)");
    expect(body(source, '.item[data-active="true"]')).toContain("var(--rialto-plum-muted)");
  });
});
