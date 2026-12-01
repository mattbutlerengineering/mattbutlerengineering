import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import colors from "../../tokens/colors.json";
import darkColors from "../../tokens/colors.dark.json";
import { contrastRatio, resolveOn } from "../../test/contrast";

const css = readFileSync(new URL("./TapeChart.module.css", import.meta.url), "utf8");

const channels = (hex: string): number[] =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** color-mix(in srgb, fg pct%, bg) as a hex string. */
function mix(fg: string, pct: number, bg: string): string {
  const f = channels(fg);
  const b = channels(bg);
  const out = f.map((c, i) => Math.round((c * pct) / 100 + (b[i] ?? 0) * (1 - pct / 100)));
  return `#${out.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

describe("TapeChart bar meta text (#10746)", () => {
  it("is overridden to text-primary on every tinted bar status", () => {
    for (const status of ["tentative", "checkedIn"]) {
      expect(css).toMatch(
        new RegExp(
          `\\.bar\\[data-status="${status}"\\] \\.barMeta[^{]*\\{[^}]*color: var\\(--rialto-text-primary\\)`
        )
      );
    }
  });

  it.each([
    ["light", colors],
    ["dark", darkColors],
  ] as const)("text-primary on the tentative bar is >= 4.5:1 (%s)", (_name, t) => {
    const bar = mix(t.color.semantic.warning.default.$value, 15, t.color.surface.elevated.$value);
    expect(contrastRatio(resolveOn(t.color.text.primary.$value, bar), bar)).toBeGreaterThanOrEqual(
      4.5
    );
  });
});
