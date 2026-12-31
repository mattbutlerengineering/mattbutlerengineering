import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { SRC } from "./style-scan.js";

/** The first block for `selector` in a stylesheet under `src/`. */
function block(file: string, selector: string): string {
  const css = readFileSync(join(SRC, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const start = css.indexOf(`\n${selector} {`);
  return start < 0 ? "" : css.slice(start, css.indexOf("}", start));
}

/** ADR-090: the dividers under the venue switcher and the breadcrumb bar are one line. */
describe("ADR-090 docked chrome", () => {
  it.each([
    ["components/VenueSwitcher.module.css", ".root"],
    ["components/DashboardLayout.module.css", ".breadcrumbBar"],
  ])("%s %s takes the shared chrome row height", (file, selector) => {
    expect(block(file, selector)).toContain("block-size: var(--hospitality-chrome-row)");
  });

  it.each([".commandHint", ".chatToggle"])("%s is flat, not a raised card", (selector) => {
    const css = block("components/DashboardLayout.module.css", selector);
    expect(css).toContain("box-shadow: none");
  });
});
