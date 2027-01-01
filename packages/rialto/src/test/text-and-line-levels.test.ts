import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import colors from "../tokens/colors.json";
import darkColors from "../tokens/colors.dark.json";
import surfaces from "../tokens/colors.surfaces.json";
import { contrastRatio, resolveOn } from "./contrast";

const SRC = resolve(__dirname, "..");
const light = colors.color;
const dark = darkColors.color;
const { tinted, velvet } = surfaces["surface-scope"];

type Value = { readonly $value: string };
type ScopeTokens = Readonly<
  Record<"surface" | "text-secondary" | "text-tertiary" | "border" | "border-subtle", Value>
>;

const scope = (tokens: ScopeTokens) => ({
  surface: tokens.surface.$value,
  secondary: tokens["text-secondary"].$value,
  tertiary: tokens["text-tertiary"].$value,
  border: tokens.border.$value,
  subtle: tokens["border-subtle"].$value,
});
const theme = (tokens: typeof light | typeof dark) => ({
  surface: tokens.surface.default.$value,
  secondary: tokens.text.secondary.$value,
  tertiary: tokens.text.tertiary.$value,
  border: tokens.border.default.$value,
  subtle: tokens.border.subtle.$value,
});

/** `.darkSurface` is dark in both themes and sets its tokens in CSS, not in the token JSON. */
const darkSurface = () => {
  const css = readFileSync(join(SRC, "styles/surfaces.module.css"), "utf8");
  const body = /\n\.darkSurface \{([^}]*)\}/.exec(css)?.[1] ?? "";
  const value = (name: string) =>
    new RegExp(`(?:^|\\s)${name}:\\s*([^;]+);`).exec(body)?.[1] ?? `missing ${name}`;
  return {
    surface: value("background"),
    secondary: value("--rialto-text-secondary"),
    tertiary: value("--rialto-text-tertiary"),
    border: value("--rialto-border"),
    subtle: value("--rialto-border-subtle"),
  };
};

const SCOPES = [
  ["light", theme(light)],
  ["dark", theme(dark)],
  ["tinted", scope(tinted.light)],
  ["velvet", scope(velvet.light)],
  ["dark velvet", scope(velvet.dark)],
  ["darkSurface", darkSurface()],
] as const;

describe.each(SCOPES)("levels on %s", (_name, t) => {
  const on = (color: string) => contrastRatio(resolveOn(color, t.surface), t.surface);

  it("tells secondary text from tertiary, and keeps both readable (ADR-095)", () => {
    expect(on(t.tertiary)).toBeGreaterThanOrEqual(4.5);
    expect(on(t.secondary) / on(t.tertiary)).toBeGreaterThanOrEqual(1.25);
  });

  it("draws a decorative line visibly lighter than a control edge (ADR-096)", () => {
    expect(on(t.subtle)).toBeGreaterThanOrEqual(1.4);
    expect(on(t.border) / on(t.subtle)).toBeGreaterThanOrEqual(1.6);
  });
});

describe("text size floor (ADR-094)", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".css")
  );

  it("is 12px at the smallest step of the scale", () => {
    const css = readFileSync(join(SRC, "tokens/typography.css"), "utf8");
    expect(css).toMatch(/--rialto-text-xs: 0\.75rem;/);
  });

  it("is not undercut by a raw size anywhere but the keycap", () => {
    const small = files.flatMap((file) =>
      [
        ...readFileSync(join(SRC, file), "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .matchAll(/font-size:\s*([\d.]+)(px|rem)\b/g),
      ]
        .filter(([, size, unit]) => Number(size) * (unit === "rem" ? 16 : 1) < 12)
        .map(([declaration]) => `${file}: ${declaration}`)
    );
    expect(small.filter((line) => !line.startsWith("components/Kbd/"))).toEqual([]);
  });
});
