import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ADR-054: touch devices get a 44px floor on every Button and Input size. Mouse
 * density is unchanged: a desktop `min-block-size` from the 40px size token grew
 * rows past the availability page height budgets, so it is deliberately absent.
 */
const css = (name: string): string =>
  readFileSync(resolve(__dirname, name, `${name}.module.css`), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    ""
  );

describe("mouse density is unchanged; only touch gets a height floor", () => {
  it("Button sizes set no min-block-size outside the coarse-pointer query", () => {
    const source = css("Button").replace(/@media[^{]*\{[\s\S]*?\n\}/g, "");
    expect(source).not.toContain("min-block-size");
  });

  it("Input sets no min-block-size outside the coarse-pointer query", () => {
    const source = css("Input").replace(/@media[^{]*\{[\s\S]*?\n\}/g, "");
    expect(source).not.toContain("min-block-size");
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

describe("controls that draw their own button keep the touch floor", () => {
  const coarse = (selector: string, property: string) =>
    new RegExp(`pointer: coarse\\)\\s*\\{[^@]*\\${selector}\\b[^{]*\\{[^}]*${property}: 44px`);

  it.each([
    ["ConfirmDialog", ".button", "min-block-size"],
    ["Toast", ".action", "min-block-size"],
    ["Toast", ".action", "min-inline-size"],
    ["Toast", ".close", "block-size"],
    ["Toast", ".close", "inline-size"],
  ])("%s %s is at least 44px (%s) under (pointer: coarse)", (component, selector, property) => {
    expect(css(component)).toMatch(coarse(selector, property));
  });
});
