import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Restyle batch 4 (#10526): data and dates. Row and option hover are
 * plum-muted, the today marker is plum, the selected day stays gold.
 */
const css = (name: string): string =>
  readFileSync(resolve(__dirname, name, `${name}.module.css`), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    ""
  );

const body = (source: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?:^|[{}])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(source);
  if (!m) throw new Error(`Rule not found: ${selector}`);
  return m[1] as string;
};

describe("Table row hover is plum-muted", () => {
  it("has no gold rgb() literal on rows", () => {
    expect(css("Table")).not.toMatch(/rgb\(196 146 42/);
  });

  it("plain and striped row hover use plum-muted", () => {
    const source = css("Table");
    expect(body(source, ".tr:hover")).toContain("var(--rialto-plum-muted)");
    expect(body(source, ".striped .tr:nth-child(even):hover")).toContain(
      "var(--rialto-plum-muted)"
    );
  });
});

describe("Table header band is tinted", () => {
  it("band layers plum-muted over the surface gradient", () => {
    expect(body(css("Table"), ".thead")).toContain("var(--rialto-plum-muted)");
  });

  it("header text moves to secondary for contrast on the tint", () => {
    expect(body(css("Table"), ".th")).toContain("color: var(--rialto-text-secondary)");
  });
});

// `th` is centred by the UA stylesheet and ignores the table's inherited
// text-align, so titles floated over left-aligned values (#14079).
describe("Table header titles align with their column", () => {
  it("starts-aligns header cells", () => {
    expect(body(css("Table"), ".th")).toContain("text-align: start");
  });

  it("lets the column alignment helpers override it", () => {
    const source = css("Table");
    expect(source.indexOf(".alignRight {")).toBeGreaterThan(source.indexOf(".th {"));
    expect(source.indexOf(".alignCenter {")).toBeGreaterThan(source.indexOf(".th {"));
  });
});

describe("Calendar markers", () => {
  it("today marker is plum", () => {
    expect(body(css("Calendar"), ".dayToday")).toContain("var(--rialto-plum)");
  });

  it("selected day stays gold", () => {
    expect(body(css("Calendar"), ".daySelected,\n.daySelected:hover")).toContain(
      "var(--rialto-accent)"
    );
  });
});

describe("TimePicker option hover is plum-muted", () => {
  it("hover and active option", () => {
    expect(body(css("TimePicker"), '.option:hover,\n.option[data-active="true"]')).toContain(
      "var(--rialto-plum-muted)"
    );
  });
});
