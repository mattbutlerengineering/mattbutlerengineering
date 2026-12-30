/**
 * Dark-theme lap-time text on the Scroll Area Usage Example sits on the Card
 * sheen gradient. `--rialto-text-secondary` is about 3:1 on the lightest stop
 * of that gradient; WCAG AA needs 4.5:1.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));

type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];

const channel = (c: number): number => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb): number =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const ratio = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi as number) + 0.05) / ((lo as number) + 0.05);
};
const over = (fg: Rgba, bg: Rgb): Rgb => [
  fg[0] * fg[3] + bg[0] * (1 - fg[3]),
  fg[1] * fg[3] + bg[1] * (1 - fg[3]),
  fg[2] * fg[3] + bg[2] * (1 - fg[3]),
];

const parseColor = (raw: string): Rgba => {
  const s = raw.trim();
  if (s.startsWith("#")) {
    return [
      parseInt(s.slice(1, 3), 16),
      parseInt(s.slice(3, 5), 16),
      parseInt(s.slice(5, 7), 16),
      1,
    ];
  }
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[/,]\s*([\d.]+))?\s*\)$/.exec(s);
  if (!m) throw new Error(`Unparseable color: ${raw}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? Number(m[4]) : 1];
};

const page = readFileSync(resolve(__dirname, "./ScrollAreaPage.tsx"), "utf8");
const colorsCss = readFileSync(
  resolve(__dirname, "../../../../../packages/rialto/src/tokens/colors.css"),
  "utf8"
).replace(/\/\*[\s\S]*?\*\//g, "");

const darkBlock = /\[data-theme="dark"\]\s*\{([^}]+)\}/.exec(colorsCss)?.[1];
if (!darkBlock) throw new Error("dark theme tokens not found");
const darkToken = (name: string): Rgba => {
  const value = new RegExp(`${name}:\\s*([^;]+);`).exec(darkBlock)?.[1];
  if (!value) throw new Error(`Token not found: ${name}`);
  return parseColor(value);
};

describe("Scroll Area Usage Example lap-time contrast", () => {
  it("uses a text token that meets 4.5:1 on the dark Card sheen", () => {
    const usage = page.slice(page.indexOf('aria-label="Lap times"'));
    const color = /color:\s*"var\((--rialto-text-[\w-]+)\)"/.exec(usage)?.[1];
    expect(color).toBeDefined();

    // Card gradient top stop: 70% elevated + 30% white sheen.
    const elevated = darkToken("--rialto-surface-elevated");
    const lightest: Rgb = [
      elevated[0] * 0.7 + 255 * 0.3,
      elevated[1] * 0.7 + 255 * 0.3,
      elevated[2] * 0.7 + 255 * 0.3,
    ];
    const fg = darkToken(color as string);
    expect(ratio(over(fg, lightest), lightest)).toBeGreaterThanOrEqual(4.5);
  });
});
