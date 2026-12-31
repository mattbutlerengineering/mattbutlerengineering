import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";

const read = (file: string) => readFileSync(resolve(__dirname, file), "utf8");

// The ACMM trend chart sat directly under the stat cards, borders touching (#14212).
describe("ACMM trend chart spacing", () => {
  it("opens the same large spacing gap Queue Efficiency uses", () => {
    const rule = /\.acmmTrend \{([^}]*)\}/.exec(read("AiHealthPage.module.css"))?.[1];
    expect(rule).toContain("margin-block-start: var(--rialto-space-lg)");
  });

  it("wraps the ACMM trend chart in that class", () => {
    expect(read("AiHealthPage.tsx")).toMatch(
      /className=\{styles\.acmmTrend\}>\s*<TrendSlot[^>]*>\s*<TrendChart\s+series=\{trends\.acmmLevel\}/
    );
  });
});
