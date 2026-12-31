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
    [
      "components/VenueSwitcher.module.css",
      ".root",
      /\n\s*block-size: var\(--hospitality-chrome-row, auto\)/,
    ],
    [
      "components/DashboardLayout.module.css",
      ".breadcrumbBar",
      /\n\s*min-block-size: var\(--hospitality-chrome-row\)/,
    ],
  ])("%s %s takes the shared chrome row height", (file, selector, height) => {
    expect(block(file, selector)).toMatch(height);
  });

  /* The floor-plan error screen renders the switcher outside the layout that names the row. */
  it("pads the venue switcher where no row height is defined", () => {
    expect(block("components/VenueSwitcher.module.css", ".root")).toContain(
      "padding-block: var(--rialto-space-xs)"
    );
  });

  /* Rialto's secondary Button raises itself on hover and press at (0,2,0). */
  it.each([".commandHint", ".chatToggle", ".mobileSidebarToggle"])(
    "%s stays flat on hover and press",
    (selector) => {
      const css = readFileSync(join(SRC, "components/DashboardLayout.module.css"), "utf8");
      for (const state of ["hover", "active"]) {
        expect(css).toContain(`.root ${selector}:${state}:not(:focus-visible)`);
      }
    }
  );

  it.each([".commandHint", ".chatToggle"])("%s is flat, not a raised card", (selector) => {
    const css = block("components/DashboardLayout.module.css", selector);
    expect(css).toContain("box-shadow: none");
  });

  /* A taller bar pushes page content past e2e/fold-budget.spec.ts's ratchet (Guests, 312px). */
  it("keeps the row short for a mouse and tall enough for a 44px touch control", () => {
    const css = readFileSync(join(SRC, "components/DashboardLayout.module.css"), "utf8");
    expect(css).toMatch(/--hospitality-chrome-row: 3rem;/);
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*\.root \{\s*--hospitality-chrome-row: 3\.5rem;/
    );
  });
});
