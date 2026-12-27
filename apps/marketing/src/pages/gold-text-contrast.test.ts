import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";

const read = (file: string) => readFileSync(resolve(__dirname, file), "utf8");
const rule = (css: string, selector: string) =>
  new RegExp(`\\.${selector} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";

// --rialto-accent is 3.3:1 on a light card, under WCAG AA's 4.5:1 for small
// text (#14211). Mixed 70/30 with the primary text colour it reaches 4.6:1 or
// more on the light surfaces and stays above 8:1 in dark mode.
const READABLE_GOLD =
  "color: color-mix(in srgb, var(--rialto-accent) 70%, var(--rialto-text-primary))";

describe("small gold text contrast", () => {
  it("darkens the Recent AI Changes links", () => {
    expect(rule(read("MetricsPage.module.css"), "changeLink")).toContain(READABLE_GOLD);
  });

  it("darkens the factory stage step numbers", () => {
    const css = read("../components/factory/FactorySection.module.css");
    expect(rule(css, "stageStep")).toContain(READABLE_GOLD);
  });
});
