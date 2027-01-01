/**
 * A component token exists only if something reads it (ADR-098). 114 of 140 were read by nothing,
 * so overriding one, as the docs suggested, changed nothing on screen.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SHEET = resolve(__dirname, "component-tokens.css");
const ROOT = resolve(__dirname, "../../../..");

/** Shipped sources: a read in a test or a story gives a token no effect. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return /^(node_modules|dist|test)$/.test(entry.name) ? [] : sources(path);
    return /\.(css|tsx?)$/.test(entry.name) && !/\.(test|stories)\./.test(entry.name) ? [path] : [];
  });
}

const srcDirs = ["apps", "packages"].flatMap((group) =>
  readdirSync(join(ROOT, group), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(ROOT, group, entry.name, "src"))
    .filter((dir) => readdirSync(join(dir, "..")).includes("src"))
);

describe("component tokens", () => {
  it("are all read by a stylesheet or a component", () => {
    const css = readFileSync(SHEET, "utf8");
    const declared = new Set(
      [...css.matchAll(/^\s*(--rialto-[\w-]+)\s*:/gm)].map(([, name]) => name)
    );
    const read = new Set(
      srcDirs
        .flatMap(sources)
        .flatMap((file) =>
          [...readFileSync(file, "utf8").matchAll(/var\(\s*(--rialto-[\w-]+)/g)].map(
            ([, name]) => name
          )
        )
    );
    expect(declared.size).toBeGreaterThan(0);
    expect([...declared].filter((name) => !read.has(name))).toEqual([]);
  });
});
