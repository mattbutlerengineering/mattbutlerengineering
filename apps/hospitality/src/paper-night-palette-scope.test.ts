import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The paper night's art palette exception (apps/hospitality/CLAUDE.md, ADR-070):
 * literal hex colours may live in `night-palette.ts` and nowhere else under
 * `paper-night/`, so the exception cannot spread. Tests are exempt; they
 * assert on colours.
 */
const DIR = join(dirname(fileURLToPath(import.meta.url)), "components/showcase/paper-night");
const PALETTE = "night-palette.ts";
const HEX = /#[0-9a-f]{3,8}\b/i;
const COLOUR_FUNCTION = /(?<![\w-])(?:rgba?|hsla?)\(/i;

const sources = readdirSync(DIR).filter(
  (name) => /\.(ts|tsx|css)$/.test(name) && !/\.test\./.test(name)
);

describe("paper-night palette scope", () => {
  it("finds the sources it guards", () => {
    expect(sources).toContain(PALETTE);
    expect(sources.length).toBeGreaterThan(5);
  });

  it.each(sources.filter((name) => name !== PALETTE))("%s holds no literal colour", (name) => {
    const text = readFileSync(join(DIR, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(HEX.test(text), `${name} has a hex colour`).toBe(false);
    expect(COLOUR_FUNCTION.test(text), `${name} has rgb()/hsl()`).toBe(false);
  });
});
