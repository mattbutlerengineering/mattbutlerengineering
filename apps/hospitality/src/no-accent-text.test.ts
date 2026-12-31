import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Gold on the light surfaces measures 3.16:1, under the 4.5:1 text needs (#15545). Accent stays
 * for borders, fills and backgrounds; words use a text token.
 */
const SRC_ROOT = dirname(fileURLToPath(import.meta.url));

/** Rules that colour a drawing rather than words; graphics need only 3:1. */
const NOT_TEXT: ReadonlySet<string> = new Set(["components/VenueSwitcher.module.css .checkmark"]);

const RULE = /([^{}]+)\{([^{}]*)\}/g;
const ACCENT_COLOR = /(?:^|;)\s*color\s*:[^;]*--rialto-accent/;

function accentTextRules(file: string): string[] {
  const css = readFileSync(resolve(SRC_ROOT, file), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "");
  return [...css.matchAll(RULE)]
    .filter(([, , body]) => ACCENT_COLOR.test(body ?? ""))
    .map(([, selector]) => `${file} ${(selector ?? "").trim().replace(/\s+/g, " ")}`);
}

describe("gold is never a text colour", () => {
  it("no stylesheet sets `color` from an accent token", () => {
    const offenders = readdirSync(SRC_ROOT, { recursive: true, encoding: "utf-8" })
      .map((file) => join(file).split(sep).join("/"))
      .filter((file) => file.endsWith(".css"))
      .flatMap(accentTextRules)
      .filter((rule) => !NOT_TEXT.has(rule))
      .sort();

    expect(offenders).toEqual([]);
  });
});
