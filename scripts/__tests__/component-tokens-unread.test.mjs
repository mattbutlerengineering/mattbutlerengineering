import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A component token exists only if something reads it (ADR-098). 115 of 140 were read by nothing,
 * so overriding one, as the docs suggested, changed nothing on screen. Lives here, not in rialto,
 * because the readers are in every app and this suite hashes them.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SHEET = "packages/rialto/src/tokens/component-tokens.css";

const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "");
const sourceOf = (file) => withoutComments(readFileSync(join(ROOT, file), "utf8"));

/** Shipped sources: a read in a test or a story gives a token no effect. */
const files = execFileSync("git", ["ls-files", "apps", "packages"], { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter(
    (file) => /\/src\/.*\.(css|tsx?)$/.test(file) && !/\.(test|stories)\.|\/test\//.test(file)
  )
  .filter((file) => file !== SHEET);

describe("component tokens", () => {
  it("are all read by a stylesheet or a component", () => {
    const declared = new Set(
      [...sourceOf(SHEET).matchAll(/^\s*(--rialto-[\w-]+)\s*:/gm)].map(([, name]) => name)
    );
    const read = new Set(
      files.flatMap((file) =>
        [...sourceOf(file).matchAll(/var\(\s*(--rialto-[\w-]+)/g)].map(([, name]) => name)
      )
    );
    expect(declared.size).toBeGreaterThan(0);
    expect([...declared].filter((name) => !read.has(name))).toEqual([]);
  });
});
