import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Restyle batch 2 (#10524): form controls match the Input remap (plum caret,
 * selection and hover border), hover/indeterminate tints are plum-muted, and
 * checked/selected stay gold. Checkbox, Toggle and NumberInput carry no
 * literal colours.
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

describe("form controls use tokens, not literal colours", () => {
  for (const name of ["Checkbox", "Toggle", "NumberInput"]) {
    it(`${name}.module.css has no rgb()/hex literals`, () => {
      expect(css(name)).not.toMatch(/rgb\(|#[0-9a-fA-F]{3,8}\b/);
    });
  }
});

describe("text fields match the Input remap", () => {
  for (const [name, field] of [
    ["TextArea", ".textarea"],
    ["Autocomplete", ".input"],
    ["NumberInput", ".input"],
  ] as const) {
    it(`${name} caret, selection and hover border are plum`, () => {
      const source = css(name);
      expect(body(source, field)).toContain("caret-color: var(--rialto-input-caret)");
      expect(body(source, `${field}::selection`)).toContain("var(--rialto-input-selection-bg)");
      expect(body(source, `${field}::selection`)).toContain("var(--rialto-input-selection-text)");
    });
  }
  it("TextArea and Autocomplete hover border is the Input plum", () => {
    expect(body(css("TextArea"), ".textarea:hover")).toContain("var(--rialto-input-border-hover)");
    expect(body(css("Autocomplete"), ".input:hover")).toContain("var(--rialto-input-border-hover)");
  });
  it("NumberInput field hover border is the Input plum", () => {
    expect(body(css("NumberInput"), ".input:hover")).toContain("var(--rialto-input-border-hover)");
  });
  it("NumberInput focus ring is gold, and red only in the error state", () => {
    const source = css("NumberInput");
    expect(body(source, ".control:focus-within")).toContain("var(--rialto-accent)");
    expect(body(source, ".error .control:focus-within")).toContain("var(--rialto-error)");
  });
});

describe("plum-muted is the hover tint; gold stays selected", () => {
  it("Checkbox and radio rows hover plum-muted", () => {
    expect(body(css("Checkbox"), ".checkboxItem:hover")).toContain("var(--rialto-plum-muted)");
    expect(body(css("Checkbox"), ".radioItem:hover")).toContain("var(--rialto-plum-muted)");
  });
  it("Checkbox checked box stays gold", () => {
    expect(css("Checkbox")).toMatch(/\.input:checked \+ \.box,[^{]*\{[^}]*var\(--rialto-accent\)/);
  });
  it("Toggle checked track stays gold", () => {
    expect(css("Toggle")).toContain("background: var(--rialto-accent)");
  });
  it("SegmentedControl hover and Autocomplete option hover are plum-muted", () => {
    expect(body(css("SegmentedControl"), '.segment:hover:not([aria-disabled="true"])')).toContain(
      "var(--rialto-plum-muted)"
    );
    expect(body(css("Autocomplete"), ".option:hover")).toContain("var(--rialto-plum-muted)");
  });
  it("Autocomplete active option stays gold", () => {
    expect(body(css("Autocomplete"), ".optionActive")).toContain("var(--rialto-accent-muted)");
  });
});
