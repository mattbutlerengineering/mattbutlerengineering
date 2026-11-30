/**
 * Identity token test: contrast and pairwise distance for the 21 neutral
 * identity slots (feature resource-identity, docs/features/resource-identity).
 *
 * Reads the DTCG source (colors.identity.json); src/tokens/colors.css is
 * generated from it and drift-checked, so asserting on the JSON asserts on
 * the shipped values. Frame shape separation is the app registry's test
 * (rialto knows slots, not shapes).
 *
 *   - stroke and glyph vs chip fill and vs the surfaces behind: 3:1 (WCAG
 *     non-text), in light, dark and `prefers-contrast: more`.
 *   - different-family slots, and every slot vs error / warning / success /
 *     accent: OKLab distance above OKLAB_FLOOR. Same-family pairs are exempt
 *     (shape separates them).
 */

import { describe, it, expect } from "vitest";
import colors from "../tokens/colors.json";
import darkColors from "../tokens/colors.dark.json";
import identity from "../tokens/colors.identity.json";
import { contrastRatio, resolveOn } from "./contrast";

/** Spike-measured minimum was 0.0534; floor is that rounded down (spike.md (b)). */
const OKLAB_FLOOR = 0.05;
const NON_TEXT_MIN = 3;
const FAMILIES = ["place", "seating", "hours", "rules", "guest", "queue", "offering"] as const;

type Mode = "light" | "dark" | "light-more" | "dark-more";
const MODES: readonly Mode[] = ["light", "dark", "light-more", "dark-more"];

interface Paint {
  readonly fill: string;
  readonly stroke: string;
  readonly glyph: string;
  readonly edge: string;
}

const scope = identity["identity-scope"] as Record<
  string,
  Record<Mode, { identity: Record<string, { $value: string }> }>
>;
const slots = Object.keys(scope);

function paint(slot: string, mode: Mode): Paint {
  const group = scope[slot]?.[mode]?.identity;
  if (group === undefined) throw new Error(`slot ${slot} has no ${mode} group`);
  return {
    fill: group["fill"]!.$value,
    stroke: group["stroke"]!.$value,
    glyph: group["glyph"]!.$value,
    edge: group["edge"]!.$value,
  };
}

const themeOf = (mode: Mode) => (mode.startsWith("dark") ? "dark" : "light");

const SURFACES = {
  light: {
    surface: colors.color.surface.default.$value,
    elevated: colors.color.surface.elevated.$value,
    semantic: [
      colors.color.semantic.error.default.$value,
      colors.color.semantic.warning.default.$value,
      colors.color.semantic.success.default.$value,
      colors.color.accent.default.$value,
    ],
  },
  dark: {
    surface: darkColors.color.surface.default.$value,
    elevated: darkColors.color.surface.elevated.$value,
    semantic: [
      darkColors.color.semantic.error.default.$value,
      darkColors.color.semantic.warning.default.$value,
      darkColors.color.semantic.success.default.$value,
      darkColors.color.accent.default.$value,
    ],
  },
} as const;

function mix(fg: string, bg: string, alpha: number): string {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [f, b] = [rgb(fg), rgb(bg)];
  return `#${f
    .map((v, i) =>
      Math.round(v * alpha + b[i]! * (1 - alpha))
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`;
}

// OKLab (Ottosson), enough for a distance check.
function oklab(hex: string): [number, number, number] {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255)) as [
    number,
    number,
    number,
  ];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function distance(a: string, b: string): number {
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

describe("identity slots: structure", () => {
  it("declares 21 slots, three per family", () => {
    expect(slots).toHaveLength(21);
    for (const family of FAMILIES) {
      expect(slots.filter((s) => s.startsWith(`${family}-`)).sort()).toEqual([
        `${family}-1`,
        `${family}-2`,
        `${family}-3`,
      ]);
    }
  });

  it("every slot declares fill, stroke, glyph and edge in all four modes", () => {
    for (const slot of slots) {
      for (const mode of MODES) {
        const p = paint(slot, mode);
        for (const value of Object.values(p)) expect(value).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });
});

describe.each(MODES)("identity slots: contrast (%s)", (mode) => {
  const theme = themeOf(mode);
  const surfaces = SURFACES[theme];

  it.each(slots)("%s stroke and glyph reach 3:1 on the chip fill and the surfaces", (slot) => {
    const p = paint(slot, mode);
    const mutedCard = mix(p.stroke, surfaces.elevated, 0.08);
    const backgrounds = [p.fill, surfaces.surface, surfaces.elevated, mutedCard].map((bg) =>
      resolveOn(bg, surfaces.surface)
    );
    for (const fg of [p.stroke, p.glyph]) {
      for (const bg of backgrounds) {
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(NON_TEXT_MIN);
      }
    }
  });
});

describe.each(["light", "dark"] as const)("identity slots: distance (%s)", (mode) => {
  const surfaces = SURFACES[mode];

  it("every different-family pair stays above the OKLab floor", () => {
    for (const a of slots) {
      for (const b of slots) {
        if (a >= b || a.split("-")[0] === b.split("-")[0]) continue;
        expect(
          distance(paint(a, mode).stroke, paint(b, mode).stroke),
          `${a} vs ${b}`
        ).toBeGreaterThan(OKLAB_FLOOR);
      }
    }
  });

  it("every slot stays above the floor from error, warning, success and accent", () => {
    for (const slot of slots) {
      for (const hue of surfaces.semantic) {
        expect(distance(paint(slot, mode).stroke, hue), `${slot} vs ${hue}`).toBeGreaterThan(
          OKLAB_FLOOR
        );
      }
    }
  });
});
