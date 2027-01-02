// @vitest-environment node
/**
 * Coarse-pointer touch-target floor — #11945
 *
 * `.trigger` has no min-block-size, so it can render under the WCAG 2.5.8
 * 44px minimum target size for touch. Mouse/trackpad users keep the
 * compact density; only coarse-pointer (touch) devices need the floor.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CSS_PATH = join(dirname(fileURLToPath(import.meta.url)), "Select.module.css");

describe("Select coarse-pointer touch target", () => {
  it("gives .trigger a 44px min-block-size floor under (pointer: coarse)", () => {
    const css = readFileSync(CSS_PATH, "utf-8");

    const coarsePointerBlock = css.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/);
    expect(
      coarsePointerBlock,
      "expected an @media (pointer: coarse) block in Select.module.css"
    ).not.toBeNull();

    const blockBody = coarsePointerBlock?.[1] ?? "";
    expect(blockBody).toMatch(/\.trigger[\s\S]*min-block-size:\s*44px/);
  });

  it("sizes the base .trigger from the shared md token outside the coarse-pointer query", () => {
    const css = readFileSync(CSS_PATH, "utf-8");
    const withoutMediaQueries = css.replace(/@media[^{]*\{[\s\S]*?\n\}/g, "");

    const triggerRule = withoutMediaQueries.match(/^\.trigger\s*\{([^}]*)\}/m);
    expect(triggerRule?.[1] ?? "").toMatch(/--rialto-control-md-height/);
  });
});
