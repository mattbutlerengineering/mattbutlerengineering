import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The dashboard sidebar is visible from 768px and takes a fixed column, so the content area is
 * far narrower than the viewport. A two-column Settings layout (main + 260px sidebar) switching
 * on at a 768px viewport overflows the Theme select's card (#11240).
 */
const css = readFileSync(resolve(process.cwd(), "src/pages/SettingsPage.module.css"), "utf8");
const twoColumnBreakpoint = (): number =>
  Number(
    /@media\s*\(min-width:\s*(\d+)px\)\s*\{\s*\.layout\s*\{[^}]*grid-template-columns:\s*1fr\s+260px/.exec(
      css
    )?.[1]
  );

describe("SettingsPage two-column layout", () => {
  it("waits for a viewport wide enough to fit the dashboard sidebar plus both columns", () => {
    expect(twoColumnBreakpoint()).toBeGreaterThanOrEqual(1025);
  });
});
