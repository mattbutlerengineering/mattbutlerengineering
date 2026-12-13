// @vitest-environment node
/**
 * Coarse-pointer touch-target floor — #11945
 *
 * `.tag` is a fixed 26px tall chip. When interactive (clickable tag or its
 * dismiss button), that is well under the WCAG 2.5.8 44px minimum target
 * size for touch. Mouse/trackpad users keep the compact density; only
 * coarse-pointer (touch) devices need the floor.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CSS_PATH = join(dirname(fileURLToPath(import.meta.url)), "Tag.module.css");

describe("Tag coarse-pointer touch target", () => {
  it("gives the interactive chip and dismiss button a 44px min-block-size floor under (pointer: coarse)", () => {
    const css = readFileSync(CSS_PATH, "utf-8");

    const coarsePointerBlock = css.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/);
    expect(
      coarsePointerBlock,
      "expected an @media (pointer: coarse) block in Tag.module.css"
    ).not.toBeNull();

    const blockBody = coarsePointerBlock?.[1] ?? "";
    expect(blockBody).toMatch(
      /\.interactive,\s*\n?\s*\.labelButton,\s*\n?\s*\.dismiss\s*\{[^}]*min-block-size:\s*44px[^}]*\}/
    );
  });

  it("does not change the base .tag height outside the coarse-pointer query", () => {
    const css = readFileSync(CSS_PATH, "utf-8");
    const withoutMediaQueries = css.replace(/@media[^{]*\{[\s\S]*?\n\}/g, "");

    const tagRule = withoutMediaQueries.match(/^\.tag\s*\{([^}]*)\}/m);
    expect(tagRule?.[1] ?? "").toMatch(/height:\s*26px/);
  });
});
