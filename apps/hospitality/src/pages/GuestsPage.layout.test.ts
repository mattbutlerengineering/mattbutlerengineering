import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// CSS modules are not applied in jsdom, so the sizing is pinned on the source rules (#10262).
const CSS = readFileSync(resolve(process.cwd(), "src/pages/GuestsPage.module.css"), "utf-8");
const TSX = readFileSync(
  resolve(process.cwd(), "src/components/crm/SearchOrchestrator.tsx"),
  "utf-8"
);

/**
 * Width the longest search placeholder needs, in rem: fr-CA "Rechercher des clients..." measured
 * 178.7px in a real browser at the input's 16px, plus 26px of padding and border.
 */
const LONGEST_PLACEHOLDER_REM = (178.7 + 26) / 16;

/** The `.search` rule that sits outside any media query. */
const search = CSS.match(/\n\.search \{([^}]*)\}/)?.[1] ?? "";

describe("GuestsPage table", () => {
  it("scrolls sideways when wider than its card, rather than clipping columns (#10973)", () => {
    const wrapper = CSS.match(/\n\.tableWrapper \{([^}]*)\}/)?.[1] ?? "";
    expect(wrapper).toMatch(/overflow-x:\s*auto/);
    expect(wrapper).not.toMatch(/hidden/);
  });
});

describe("GuestsPage search field", () => {
  it("has a flex basis that fits the longest placeholder, and grows", () => {
    const basis = search.match(/flex:\s*1 1 ([\d.]+)rem/);
    expect(Number(basis?.[1])).toBeGreaterThanOrEqual(LONGEST_PLACEHOLDER_REM);
  });

  it("never shrinks below that width, as a length and not a percentage (#10283)", () => {
    // A percentage minimum counts as 0 when .headerControls is sized to its content, so the
    // controls came out 14px narrower than the field plus the button and "Add Guest" overhung.
    const floor = search.match(/min-inline-size:\s*([\d.]+)rem\s*;/);
    expect(Number(floor?.[1])).toBeGreaterThanOrEqual(LONGEST_PLACEHOLDER_REM);
    expect(search).not.toMatch(/min-inline-size:[^;]*%/);
  });

  it("drops the basis where the controls stack, because there it would size the height", () => {
    const stacked = CSS.match(/@media \(max-width: 639px\) \{[\s\S]*?\.search \{([^}]*)\}/);
    expect(stacked?.[1]).toMatch(/flex:\s*none/);
  });

  it("keeps the Add Guest primary out of the search row, in the page header (ADR-046)", () => {
    expect(CSS).not.toMatch(/\.addGuest\s*\{/);
    expect(TSX).not.toMatch(/guests\.addGuest/);
  });

  it("wraps the toolbar, so the caption never leaves it or scrolls <main> (#10283)", () => {
    const toolbar = CSS.match(/\n\.toolbar \{([^}]*)\}/)?.[1] ?? "";
    expect(toolbar).toMatch(/flex-wrap:\s*wrap/);
  });

  it("stops wrapping the toolbar where it is a column, so the controls stay one row tall (#10283)", () => {
    const narrow = CSS.match(/@media \(max-width: 767px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    const toolbar = narrow.match(/\.toolbar \{([^}]*)\}/)?.[1] ?? "";
    expect(toolbar).toMatch(/flex-direction:\s*column/);
    expect(toolbar).toMatch(/flex-wrap:\s*nowrap/);
  });

  it("starts the controls at the edge the tiles start at, the caption at the end of its row (#10283, #15550)", () => {
    const controls = CSS.match(/\n\.headerControls \{([^}]*)\}/)?.[1] ?? "";
    const caption = CSS.match(/\n\.resultCount \{([^}]*)\}/)?.[1] ?? "";
    expect(controls).toMatch(/margin-inline-end:\s*auto/);
    expect(controls).not.toMatch(/margin-inline-start:\s*auto/);
    expect(caption).toMatch(/margin-inline-start:\s*auto/);
  });

  it("clears those auto margins in the column layout, where they would stop the stretch", () => {
    const narrow = CSS.match(/@media \(max-width: 767px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    const reset = narrow.match(/\.headerControls,\s*\.resultCount \{([^}]*)\}/)?.[1] ?? "";
    expect(reset).toMatch(/margin-inline:\s*0/);
  });

  it("applies the class to the Input that carries the search label", () => {
    const inputs = TSX.match(/<Input\b[\s\S]*?\/>/g) ?? [];
    const searchInput = inputs.find((el) => el.includes('aria-label={t("guests.search.label")}'));
    expect(searchInput).toMatch(/className=\{styles\.search\}/);
  });
});
