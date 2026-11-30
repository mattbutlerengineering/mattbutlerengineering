import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = dirname(fileURLToPath(import.meta.url));

/**
 * A resource's identity (slot, color, glyph) comes from one place: `resource-identity/`. Anywhere
 * else in the app, naming it by hand is how a resource ends up with two looks. The guard fails on
 *   - a literal `data-identity="..."` (a surface asks for a chip or `Card identity=`, it does not
 *     pick a slot). `data-identity="none"` is the neutral reset, not an identity, so it passes;
 *   - a read of a `--rialto-identity-*` custom property;
 *   - a registry glyph concept passed to `getIcon(...)` by name.
 * `resource-identity/` itself and test files are exempt; rialto's `Card` lives in rialto, not here.
 */
const IDENTITY_ATTRIBUTE = /data-identity\s*=\s*(?!["']?none["']?)/g;
const IDENTITY_VARIABLE = /--rialto-identity/g;
const GLYPH_CONCEPTS = [
  "office-building",
  "storefront",
  "folded-map",
  "panel-layout",
  "crossed-cutlery",
  "group-of-people",
  "clock-face",
  "sun",
  "alarm-clock",
  "calendar-heart",
  "closed-door",
  "scroll",
  "person",
  "ticket",
  "footprints",
  "hourglass",
  "coins",
  "armchair",
  "concierge-bell",
  "calendar-clock",
  "app-window",
];
const GLYPH_LOOKUP = new RegExp(`getIcon\\(\\s*["'\`](?:${GLYPH_CONCEPTS.join("|")})["'\`]`, "g");

/** What in `source` names an identity by hand. */
function hardcodedIdentity(source: string): string[] {
  return [IDENTITY_ATTRIBUTE, IDENTITY_VARIABLE, GLYPH_LOOKUP].flatMap((pattern) =>
    [...source.matchAll(pattern)].map((match) => match[0])
  );
}

const EXEMPT_DIR = `resource-identity${sep}`;
const SCANNED = /\.(?:ts|tsx|css)$/;
const TEST_FILE = /\.test\.(?:ts|tsx)$/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return SCANNED.test(name) && !TEST_FILE.test(name) ? [full] : [];
  });
}

describe("hardcodedIdentity", () => {
  it("fails a literal data-identity slot, in JSX, a string and a CSS selector", () => {
    expect(hardcodedIdentity(`<div data-identity="venue-1" />`)).toHaveLength(1);
    expect(hardcodedIdentity(`[data-identity="place-2"] { color: red }`)).toHaveLength(1);
    expect(hardcodedIdentity("<div data-identity={slot} />")).toHaveLength(1);
  });

  it("passes the neutral reset and attribute-presence selectors", () => {
    expect(hardcodedIdentity(`<div data-identity="none" />`)).toEqual([]);
    expect(hardcodedIdentity(`el.querySelector("[data-identity]")`)).toEqual([]);
  });

  it("fails a read of an identity custom property", () => {
    expect(hardcodedIdentity("a { color: var(--rialto-identity-stroke); }")).toHaveLength(1);
  });

  it("fails a registry glyph looked up by name, and passes other icons", () => {
    expect(hardcodedIdentity(`getIcon("hourglass")`)).toHaveLength(1);
    expect(hardcodedIdentity(`getIcon("save")`)).toEqual([]);
    expect(hardcodedIdentity(`const sun = "sun"`)).toEqual([]);
  });
});

describe("hospitality source", () => {
  it("names no resource identity by hand outside resource-identity/", () => {
    const offenders = sourceFiles(SRC)
      .map((file) => relative(SRC, file))
      .filter((file) => !file.startsWith(EXEMPT_DIR))
      .map((file) => ({ file, found: hardcodedIdentity(readFileSync(join(SRC, file), "utf8")) }))
      .filter(({ found }) => found.length > 0);
    expect(offenders).toEqual([]);
  });
});
