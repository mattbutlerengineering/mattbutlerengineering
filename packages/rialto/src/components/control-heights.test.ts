import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ADR-108: every control and button of a size reads the shared height token.
 * ADR-054's touch floor stays: 44px under (pointer: coarse).
 */
const css = (name: string): string =>
  readFileSync(resolve(__dirname, name, `${name}.module.css`), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    ""
  );

const tokens = readFileSync(resolve(__dirname, "../tokens/component-tokens.css"), "utf8");

describe("ADR-108 shared control-height tokens", () => {
  it("declares sm/md/lg and the touch floor", () => {
    expect(tokens).toContain("--rialto-control-sm-height: 32px");
    expect(tokens).toContain("--rialto-control-md-height: 40px");
    expect(tokens).toContain("--rialto-control-lg-height: 48px");
    expect(tokens).toContain("--rialto-control-touch-min: 44px");
  });

  it.each([
    ["Input", ".input", "--rialto-control-md-height"],
    ["Select", ".trigger", "--rialto-control-md-height"],
    ["Button", ".button", "--rialto-control-md-height"],
    ["Autocomplete", ".input", "--rialto-control-md-height"],
    ["Combobox", ".control", "--rialto-control-md-height"],
    ["TagsInput", ".box", "--rialto-control-md-height"],
    ["NumberInput", ".control", "--rialto-control-md-height"],
    ["SegmentedControl", ".track", "--rialto-control-md-height"],
    ["IconButton", ".iconButton", "--rialto-control-md-height"],
  ] as const)("%s %s reads %s", (name, _selector, token) => {
    expect(css(name)).toContain(token);
  });

  it("Button sm and lg read the matching tokens", () => {
    expect(css("Button")).toContain("--rialto-control-sm-height");
    expect(css("Button")).toContain("--rialto-control-lg-height");
  });

  it("Button keeps the token as a floor so a wrapping card can grow", () => {
    const button = css("Button");
    expect(button).toMatch(/\.button\s*\{[^}]*min-block-size:\s*var\(--rialto-control-height\)/);
    expect(button).not.toMatch(
      /\.button\s*\{[^}]*[^-]block-size:\s*var\(--rialto-control-height\)/
    );
  });

  it("PinInput cells stay square when a narrow card shrinks their width", () => {
    const pin = css("PinInput");
    expect(pin).toMatch(/\.cell\s*\{[^}]*height:\s*auto/);
    expect(pin).toMatch(/\.cell\s*\{[^}]*min-height:\s*0/);
    expect(pin).toMatch(/\.cell\s*\{[^}]*aspect-ratio:\s*1/);
    expect(pin).not.toMatch(/\.cell\s*\{[^}]*min-block-size:\s*var\(--rialto-control-lg-height\)/);
  });

  it("touch devices get the 44px floor on Button and Input", () => {
    expect(css("Button")).toMatch(/pointer: coarse\)[\s\S]*min-block-size: 44px/);
    expect(css("Input")).toMatch(
      /pointer: coarse\)[\s\S]*min-block-size: var\(--rialto-control-touch-min\)/
    );
  });
});

describe("the touch floor never shrinks a taller size", () => {
  it("Button lg keeps the lg token under (pointer: coarse)", () => {
    expect(css("Button")).toMatch(
      /pointer: coarse\)\s*\{[^@]*\.lg\s*\{[^}]*min-block-size:\s*var\(--rialto-control-lg-height\)/
    );
  });
});

describe("search Input", () => {
  it("keeps the native clear button", () => {
    expect(css("Input")).not.toContain("-webkit-search-cancel-button");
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
