import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// CSS modules are not applied in jsdom, so the sizing is pinned on the source rules (#10262).
const CSS = readFileSync(resolve(process.cwd(), "src/pages/AdminPage.module.css"), "utf-8");
const TSX = readFileSync(resolve(process.cwd(), "src/pages/AdminPage.tsx"), "utf-8");

/**
 * Width the longest search placeholder needs, in rem: fr-CA "Rechercher par nom ou courriel..."
 * measured 243.2px in a real browser at the input's 16px, plus 36px start padding (search icon),
 * 12px end padding and 2px of border.
 */
const LONGEST_PLACEHOLDER_REM = (243.2 + 36 + 12 + 2) / 16;

/** The `.search` rule that sits outside any media query. */
const search = CSS.match(/\n\.search \{([^}]*)\}/)?.[1] ?? "";

describe("AdminPage search field", () => {
  it("has a flex basis that fits the longest placeholder, and grows", () => {
    const basis = search.match(/flex:\s*1 1 ([\d.]+)rem/);
    expect(Number(basis?.[1])).toBeGreaterThanOrEqual(LONGEST_PLACEHOLDER_REM);
  });

  it("never shrinks below that width, except to fit a narrower toolbar", () => {
    const floor = search.match(/min-inline-size:\s*min\(100%,\s*([\d.]+)rem\)/);
    expect(Number(floor?.[1])).toBeGreaterThanOrEqual(LONGEST_PLACEHOLDER_REM);
  });

  it("drops the basis where the toolbar stacks, because there it would size the height", () => {
    const stacked = CSS.match(/@media \(max-width: 639px\) \{[\s\S]*?\n {2}\.search \{([^}]*)\}/);
    expect(stacked?.[1]).toMatch(/flex:\s*none/);
  });

  it("wraps the toolbar, so the search field's floor never squeezes the status filter", () => {
    const toolbar = CSS.match(/\n\.toolbar \{([^}]*)\}/)?.[1] ?? "";
    expect(toolbar).toMatch(/flex-wrap:\s*wrap/);
  });

  it("keeps the status filter at its full width, and applies that to the SegmentedControl", () => {
    const status = CSS.match(/\n\.status \{([^}]*)\}/)?.[1] ?? "";
    expect(status).toMatch(/flex:\s*none/);
    const control = TSX.match(/<SegmentedControl\b[\s\S]*?\/>/)?.[0] ?? "";
    expect(control).toMatch(/className=\{styles\.status\}/);
  });

  it("trims the Card padding on a phone so 375px still fits the fr-CA placeholder", () => {
    const card = CSS.match(/@media \(max-width: 639px\) \{[\s\S]*?\.card\.card \{([^}]*)\}/);
    expect(card?.[1]).toMatch(/padding:\s*var\(--rialto-space-md\)/);
    expect(TSX).toMatch(/<Card className=\{styles\.card\}>/);
  });

  it("applies the class to the Input that carries the search label", () => {
    const inputs = TSX.match(/<Input\b[\s\S]*?\/>/g) ?? [];
    const searchInput = inputs.find((el) => el.includes('aria-label={t("admin.search.label")}'));
    expect(searchInput).toMatch(/className=\{styles\.search\}/);
  });
});
