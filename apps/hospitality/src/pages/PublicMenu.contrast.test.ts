import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";

// CSS modules are not applied in jsdom, so assert on the source rule (see
// PublicBookingPage.contrast.test.ts): an accent fill needs the on-accent text token.
const css = readFileSync(resolve(process.cwd(), "src/pages/PublicMenu.module.css"), "utf8");

describe("public menu pages contrast", () => {
  it("never pairs an accent fill with the surface text token", () => {
    const rules = css.match(/[^{}]+\{[^}]*\}/g) ?? [];
    const accentFills = rules.filter((r) => /background:\s*var\(--rialto-accent\)/.test(r));
    for (const rule of accentFills) {
      expect(rule).toContain("color: var(--rialto-text-on-accent)");
    }
  });

  // CSS opacity on an ancestor composites its whole subtree against the page
  // background as one layer — a descendant's own full opacity can't undo it.
  // .itemSoldOut is the class PublicMenuDocument.tsx puts on the sold-out item's
  // <li>, an ancestor of the "Sold Out" badge (.soldOut, the accent fill
  // checked above). Dimming .itemSoldOut itself would mute that badge along
  // with it, dropping its contrast-checked pair from ~5.2:1 under WCAG AA's
  // 4.5:1 (ui-quality.md accessibility/axe-critical, color-contrast).
  it("dims the sold-out item's text, never .itemSoldOut itself (which would mute the badge nested inside it)", () => {
    const itemSoldOutRule = css.match(/(?:^|\})\s*\.itemSoldOut\s*\{([^}]*)\}/)?.[1];
    expect(itemSoldOutRule ?? "").not.toMatch(/opacity\s*:/);
  });
});
