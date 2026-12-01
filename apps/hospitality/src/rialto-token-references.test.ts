import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { walk, rel, SRC } from "./style-scan.js";

/**
 * A `var(--rialto-x)` naming a token rialto does not define resolves to nothing, so the rule
 * silently drops, or paints its fallback (`SystemHealthBadge` read `--rialto-color-green-500` and
 * always showed a hex). Every `--rialto-*` name the app reads must be declared by rialto's own
 * source or by a stylesheet in this app.
 */
const RIALTO_SRC = resolve(SRC, "../../../packages/rialto/src");
const DECLARATION = /(--rialto-[\w-]+)\s*:/g;
const REFERENCE = /var\(\s*(--rialto-[\w-]+)/g;

const declared = new Set(
  [...walk(RIALTO_SRC, [".css"]), ...walk(SRC, [".css"])].flatMap((path) =>
    [...readFileSync(path, "utf8").matchAll(DECLARATION)].map((m) => m[1])
  )
);

/** Names read by a `var()` the file builds at runtime from a prefix are skipped by the regex. */
const references = walk(SRC, [".css", ".tsx", ".ts"])
  .filter((path) => !/\.test\.tsx?$/.test(path))
  .flatMap((path) =>
    [...readFileSync(path, "utf8").matchAll(REFERENCE)].map((m) => ({
      name: m[1] ?? "",
      file: rel(path),
    }))
  );

describe("rialto token references", () => {
  it("finds the token sources", () => {
    expect(declared.size).toBeGreaterThan(100);
    expect(references.length).toBeGreaterThan(100);
  });

  it("every --rialto-* name the app reads is defined", () => {
    const unknown = references
      .filter((r) => !declared.has(r.name))
      .map((r) => `${r.file}: ${r.name}`);
    expect([...new Set(unknown)].sort()).toEqual([]);
  });
});
