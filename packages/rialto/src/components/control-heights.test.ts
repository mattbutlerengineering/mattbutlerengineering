import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Controls in one row must share a height (ADR-054). The height tokens existed
 * but nothing read them, so Button rendered 34px and Input 39px against a 40px
 * token, and a row of one of each looked uneven. The size classes now set
 * `min-block-size` from the token, and touch devices get the 44px floor.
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

describe("control heights come from the size tokens", () => {
  it("Button sizes read the button height tokens", () => {
    const source = css("Button");
    expect(body(source, ".button")).toContain("min-block-size: var(--rialto-button-md-height)");
    expect(body(source, ".sm")).toContain("min-block-size: var(--rialto-button-sm-height)");
    expect(body(source, ".lg")).toContain("min-block-size: var(--rialto-button-lg-height)");
  });

  it("Input reads the input height token", () => {
    expect(body(css("Input"), ".input")).toContain("min-block-size: var(--rialto-input-md-height)");
  });

  it("touch devices get a 44px floor on Button and Input", () => {
    expect(css("Button")).toMatch(
      /pointer: coarse\)\s*\{[^@]*\.button[^{]*\{[^}]*min-block-size: 44px/
    );
    expect(css("Input")).toMatch(
      /pointer: coarse\)\s*\{[^@]*\.input\s*\{[^}]*min-block-size: 44px/
    );
  });
});

describe("IconButton keeps the touch floor", () => {
  it("every IconButton size is 44px under (pointer: coarse)", () => {
    expect(css("IconButton")).toMatch(
      /pointer: coarse\)\s*\{[^@]*\.iconButton[^{]*\.sm[^{]*\.lg\s*\{[^}]*inline-size: 44px[^}]*block-size: 44px/
    );
  });
});
