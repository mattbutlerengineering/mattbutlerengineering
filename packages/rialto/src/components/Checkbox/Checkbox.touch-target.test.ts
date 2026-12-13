// @vitest-environment node
/**
 * Coarse-pointer touch-target floor — #11945
 *
 * `.checkboxItem` has no min-block-size, so it can render under the WCAG
 * 2.5.8 44px minimum target size for touch. Mouse/trackpad users keep the
 * compact density; only coarse-pointer (touch) devices need the floor.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CSS_PATH = join(dirname(fileURLToPath(import.meta.url)), "Checkbox.module.css");

describe("Checkbox coarse-pointer touch target", () => {
  it("gives .checkboxItem and .radioItem a 44px min-block-size floor under (pointer: coarse)", () => {
    const css = readFileSync(CSS_PATH, "utf-8");

    const coarsePointerBlock = css.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/);
    expect(
      coarsePointerBlock,
      "expected an @media (pointer: coarse) block in Checkbox.module.css"
    ).not.toBeNull();

    const blockBody = coarsePointerBlock?.[1] ?? "";
    expect(blockBody).toMatch(
      /\.checkboxItem,\s*\n?\s*\.radioItem\s*\{[^}]*min-block-size:\s*44px[^}]*\}/
    );
  });

  it("does not change .checkboxItem outside the coarse-pointer query", () => {
    const css = readFileSync(CSS_PATH, "utf-8");
    const withoutMediaQueries = css.replace(/@media[^{]*\{[\s\S]*?\n\}/g, "");

    const rule = withoutMediaQueries.match(/\.checkboxItem\s*\{([^}]*)\}/);
    expect(rule?.[1] ?? "").not.toMatch(/min-block-size/);
  });
});
