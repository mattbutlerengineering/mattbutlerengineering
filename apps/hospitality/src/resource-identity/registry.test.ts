import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getIcon } from "@mattbutlerengineering/rialto";
import { TERM_GROUPS, TERM_POSITIONS } from "../i18n/terminology.js";
import { RESOURCE_IDS, identityForTerm, identityOf } from "./registry.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const IDENTITY_TOKENS = join(HERE, "../../../../packages/rialto/src/tokens/colors.identity.json");

describe("resource identity registry", () => {
  const entries = RESOURCE_IDS.map((id) => identityOf(id));

  it("lists exactly 21 resources", () => {
    expect(RESOURCE_IDS).toHaveLength(21);
    expect(new Set(RESOURCE_IDS).size).toBe(21);
  });

  it("has an entry for every id", () => {
    for (const id of RESOURCE_IDS) expect(identityOf(id), id).toBeDefined();
  });

  it("gives every resource its own slot, glyph and (family, shape)", () => {
    expect(new Set(entries.map((e) => e.slot)).size).toBe(21);
    expect(new Set(entries.map((e) => e.glyph)).size).toBe(21);
    expect(new Set(entries.map((e) => `${e.family}/${e.shape}`)).size).toBe(21);
  });

  it("names slots as family-n and keeps three different shapes per family", () => {
    for (const e of entries) expect(e.slot).toMatch(new RegExp(`^${e.family}-[123]$`));
    const families = [...new Set(entries.map((e) => e.family))];
    expect(families).toHaveLength(7);
    for (const family of families) {
      const shapes = entries.filter((e) => e.family === family).map((e) => e.shape);
      expect(shapes.sort()).toEqual(["circle", "hexagon", "square"]);
    }
  });

  it("only uses slots the rialto tokens declare, and glyphs the icon registry resolves", () => {
    const declared = Object.keys(
      (JSON.parse(readFileSync(IDENTITY_TOKENS, "utf-8")) as { "identity-scope": object })[
        "identity-scope"
      ]
    );
    for (const e of entries) {
      expect(declared, e.slot).toContain(e.slot);
      expect(getIcon(e.glyph), e.glyph).toBeDefined();
    }
  });

  it("equals the Terminology diagram's terms minus pause plus availability", () => {
    const expected = [
      ...Object.keys(TERM_POSITIONS).filter((id) => id !== "pause"),
      "availability",
    ];
    expect([...RESOURCE_IDS].sort()).toEqual(expected.sort());
  });

  it("answers identityForTerm for resource terms and null for every other term", () => {
    const resources = new Set<string>(RESOURCE_IDS);
    const termIds = TERM_GROUPS.flatMap((g) => g.terms.map((t) => t.id));
    for (const id of termIds) {
      if (resources.has(id)) {
        expect(identityForTerm(id), id).toEqual(identityOf(id as (typeof RESOURCE_IDS)[number]));
      } else {
        expect(identityForTerm(id), id).toBeNull();
      }
    }
    expect(identityForTerm("pause")).toBeNull();
    expect(identityForTerm("not-a-term")).toBeNull();
  });
});
