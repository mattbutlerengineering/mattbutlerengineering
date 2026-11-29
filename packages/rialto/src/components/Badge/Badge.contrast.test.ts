import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio, parseColor, resolveOn } from "../../test/contrast";

/**
 * Badge text sits on a tinted gradient of its own hue, which axe reports as
 * "incomplete" and token-contrast.test.ts never composites (#10358). Every
 * value here is read from Badge.module.css and tokens/colors.css, so a change
 * to a tint, a text colour or a token re-runs the check against the source.
 */

// Read the real files via fs (never ?raw/?inline, which can false-pass).
const readCss = (path: string): string =>
  readFileSync(resolve(__dirname, path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const tokensCss = readCss("../../tokens/colors.css");
const css = readCss("Badge.module.css");

/** Body of the rule whose selector is exactly `selector`. */
const ruleBody = (source: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(source)?.[1];
  if (body === undefined) throw new Error(`Rule not found: ${selector}`);
  return body;
};

const declaration = (body: string, prop: string): string => {
  const value = new RegExp(`(?:^|[\\n;{])\\s*${prop}:\\s*([^;]+);`).exec(body)?.[1]?.trim();
  if (value === undefined) throw new Error(`Declaration not found: ${prop}`);
  return value;
};

const tokenMap = (selector: string): Map<string, string> =>
  new Map(
    [...ruleBody(tokensCss, selector).matchAll(/(--rialto-[\w-]+):\s*([^;]+);/g)].map(
      (m) => [m[1] as string, (m[2] as string).trim()] as const
    )
  );

const THEMES = {
  light: tokenMap(":root"),
  dark: tokenMap('[data-theme="dark"]'),
} as const;

const GROUNDS = ["--rialto-surface", "--rialto-surface-elevated"] as const;
const VARIANTS = ["neutral", "accent", "success", "warning", "error"] as const;

type Tokens = Map<string, string>;

const token = (tokens: Tokens, name: string): string => {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`Token not found: ${name}`);
  return value;
};

/** `color-mix(in srgb, var(a) N%, var(b))` as one `rgb(R G B / A)` value. */
const resolveMix = (tokens: Tokens, value: string): string | undefined => {
  const m = /^color-mix\(in srgb,\s*var\((--[\w-]+)\)\s+(\d+)%,\s*var\((--[\w-]+)\)\)$/.exec(value);
  if (!m) return undefined;
  const a = parseColor(token(tokens, m[1] as string));
  const b = parseColor(token(tokens, m[3] as string));
  const wa = Number(m[2]) / 100;
  const wb = 1 - wa;
  const alpha = a.alpha * wa + b.alpha * wb;
  // color-mix interpolates premultiplied channels.
  const channel = (start: number): number => {
    const ca = parseInt(a.hex.slice(start, start + 2), 16);
    const cb = parseInt(b.hex.slice(start, start + 2), 16);
    return Math.round((ca * a.alpha * wa + cb * b.alpha * wb) / alpha);
  };
  return `rgb(${channel(1)} ${channel(3)} ${channel(5)} / ${alpha})`;
};

/** A `var(--x)`, a `color-mix(...)` or a literal colour, as a token value. */
const colorValue = (tokens: Tokens, raw: string): string => {
  const value = raw.trim();
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  if (ref) return token(tokens, ref[1] as string);
  return resolveMix(tokens, value) ?? value;
};

/** The colour stops of a two-stop `linear-gradient(...)`, positions dropped. */
const gradientStops = (background: string): string[] => {
  const inner = /^linear-gradient\(([\s\S]*)\)$/.exec(background)?.[1];
  if (inner === undefined) throw new Error(`Not a linear-gradient: ${background}`);
  // Split on top-level commas only: stops may be `color-mix(...)` with commas.
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (const [i, ch] of [...inner].entries()) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(inner.slice(start));
  return parts
    .map((part) => part.trim())
    .filter((part) => !/^-?[\d.]+(deg|turn|rad)$/.test(part) && !part.startsWith("to "))
    .map((part) => part.replace(/\s+[\d.]+%$/, ""));
};

describe("Badge text on its own tint (WCAG 1.4.3, 4.5:1)", () => {
  for (const [themeName, tokens] of Object.entries(THEMES)) {
    for (const variant of VARIANTS) {
      const body = ruleBody(css, `.${variant}`);
      const text = colorValue(tokens, declaration(body, "color"));
      const stops = gradientStops(declaration(body, "background"));

      it(`${variant} has a two-stop tint in ${themeName}`, () => {
        expect(stops).toHaveLength(2);
      });

      for (const groundName of GROUNDS) {
        const ground = parseColor(token(tokens, groundName)).hex;
        for (const [index, stop] of stops.entries()) {
          const position = index === 0 ? "top" : "bottom";
          it(`${variant} in ${themeName} on ${groundName}, ${position} of the tint`, () => {
            const tint = resolveOn(colorValue(tokens, stop), ground);
            expect(contrastRatio(resolveOn(text, tint), tint)).toBeGreaterThanOrEqual(4.5);
          });
        }
      }
    }
  }
});
