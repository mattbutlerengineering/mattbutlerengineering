import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// CSS modules are not applied in jsdom, so the 375px layout is pinned on the source rules.
const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf-8");
const LIST_CSS = read("src/pages/EventsPage.module.css");
const DETAIL_CSS = read("src/pages/EventRequestDetailPage.module.css");

describe("Events pages at 375px", () => {
  it("stacks each request's facts and wraps rather than scrolling sideways", () => {
    const link = LIST_CSS.match(/\n\.link \{([^}]*)\}/)?.[1] ?? "";
    const facts = LIST_CSS.match(/\n\.facts \{([^}]*)\}/)?.[1] ?? "";
    expect(link).toMatch(/flex-direction:\s*column/);
    expect(facts).toMatch(/flex-wrap:\s*wrap/);
    expect(LIST_CSS).not.toMatch(/overflow-x:\s*(auto|scroll)/);
  });

  it("lays the detail fields out in one column until there is room for two", () => {
    const fields = DETAIL_CSS.match(/\n\.fields \{([^}]*)\}/)?.[1] ?? "";
    expect(fields).toMatch(/grid-template-columns:\s*1fr\s*;/);
    expect(DETAIL_CSS).toMatch(/@media \(min-width: 640px\)/);
  });

  it("lets long guest text wrap instead of overflowing", () => {
    expect(DETAIL_CSS).toMatch(/overflow-wrap:\s*anywhere/);
  });
});
