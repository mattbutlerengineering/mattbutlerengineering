import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const PAGE_CSS = readFileSync(
  resolve(process.cwd(), "src/pages/FloorPlanEditorPage.module.css"),
  "utf-8"
);
const PAGE_TSX = readFileSync(resolve(process.cwd(), "src/pages/FloorPlanEditorPage.tsx"), "utf-8");
const WALLS_CSS = readFileSync(
  resolve(process.cwd(), "src/components/floor-plan/WallsPanel.module.css"),
  "utf-8"
);
const LEGEND_CSS = readFileSync(
  resolve(process.cwd(), "src/components/floor-plan/TableStatusLegend.module.css"),
  "utf-8"
);

/** The page's own width, not the window's: a 767px phone leaves it 735px inside the padding. */
function narrowBlock(css: string): string {
  const start = css.indexOf("@container (max-width: 735px)");
  if (start === -1) return "";
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  return "";
}

function rule(block: string, selector: string): string {
  const match = new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`).exec(block);
  return match?.[1] ?? "";
}

function declaration(block: string, property: string): string | undefined {
  return new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`).exec(block)?.[1];
}

describe("FloorPlanEditorPage sidebar rhythm (#12551)", () => {
  it("renders the sections list without bullets or indent, keeping list semantics", () => {
    const list = rule(PAGE_CSS, "sectionList");
    expect(list).toMatch(/list-style:\s*none/);
    expect(list).toMatch(/padding:\s*0;/);
    expect(list).toMatch(/margin:\s*0;/);
    // Safari drops list semantics under `list-style: none` unless the role is explicit.
    expect(PAGE_TSX).toMatch(/<ul className=\{styles\.sectionList\} role="list">/);
  });

  it.each(["sidebar", "sidebarBlock", "sectionList", "sectionRow"])(
    "separates the children of .%s with a spacing token",
    (selector) => {
      const block = rule(PAGE_CSS, selector);
      expect(block).toMatch(/flex-direction:\s*column/);
      expect(block).toMatch(/gap:\s*var\(--rialto-space-/);
    }
  );

  it("styles 'Walls and windows' like the other sidebar headings", () => {
    const title = rule(WALLS_CSS, "title");
    const sidebarTitle = rule(PAGE_CSS, "sidebarTitle");
    expect(declaration(title, "font-size")).toBe(declaration(sidebarTitle, "font-size"));
    expect(declaration(title, "font-weight")).toBe(declaration(sidebarTitle, "font-weight"));
  });
});

describe("FloorPlanEditorPage narrow layout (phones, and beside the open chat)", () => {
  const narrow = narrowBlock(PAGE_CSS);

  it("answers to the page's width, which the docked chat takes from (#14876)", () => {
    expect(rule(PAGE_CSS, "root")).toMatch(/container-type:\s*inline-size/);
  });

  it("stacks the canvas above the side panel when there is no room for both", () => {
    expect(rule(narrow, "content")).toMatch(/flex-direction:\s*column/);
    expect(rule(narrow, "content")).toMatch(/overflow-y:\s*auto/);
  });

  it("gives the canvas and sidebar the full width instead of side-by-side columns", () => {
    expect(rule(narrow, "canvasArea")).toMatch(/flex:\s*none/);
    expect(rule(narrow, "sidebar")).toMatch(/width:\s*auto/);
    expect(rule(narrow, "sidebar")).toMatch(/flex-shrink:\s*0/);
  });

  it("wraps the header so the title and actions never overflow the viewport", () => {
    expect(rule(narrow, "header")).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(narrow, "header")).toMatch(/gap:\s*var\(--rialto-space-/);
    expect(rule(narrow, "headerRight")).toMatch(/flex-wrap:\s*wrap/);
  });

  it("never introduces horizontal scroll", () => {
    expect(narrow).not.toMatch(/overflow-x:\s*(auto|scroll)/);
  });
});

describe("TableStatusLegend items never break mid-word", () => {
  it("keeps each item on one line; the list wraps between items", () => {
    expect(rule(LEGEND_CSS, "item")).toMatch(/white-space:\s*nowrap/);
    expect(LEGEND_CSS).toMatch(/\.legend\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(LEGEND_CSS).not.toMatch(/overflow-wrap:\s*anywhere/);
  });
});

describe("plan floor picker width (#12563)", () => {
  it("sits in a flex-column block like the section pickers so the Select stretches to the same width", () => {
    const wrapper =
      /<div([^>]*)>\s*<Text className=\{styles\.detailLabel\}>\{t\("floorPlan\.planFloor\.label"\)\}/.exec(
        PAGE_TSX
      );
    expect(wrapper?.[1]).toContain("styles.sidebarBlock");
  });
});
