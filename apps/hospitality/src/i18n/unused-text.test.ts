import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import enUS from "./catalogs/en-US.json";

/**
 * Every page, the guests' booking page included, downloads the whole en-US catalog at start, and
 * its size limit has turned `main` red more than once (#15057, #15110). Text left behind by a
 * removed screen is paid for by every visitor, so it goes with the screen.
 */
const SRC = resolve(__dirname, "..");
const PLURAL = /(?:_ordinal)?_(?:zero|one|two|few|many|other)$/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "catalogs" ? [] : sourceFiles(path);
    const isSource = /\.tsx?$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name);
    return isSource ? [readFileSync(path, "utf8")] : [];
  });
}

function keysOf(node: object, prefix = ""): string[] {
  return Object.entries(node).flatMap(([name, value]) => {
    const key = `${prefix}${name}`;
    return typeof value === "object" ? keysOf(value as object, `${key}.`) : [key];
  });
}

/** `${K}.x` with `const K = "a.b"` in the same file reads as `a.b.x`. */
function withConstants(file: string): string {
  const constants = [...file.matchAll(/const (\w+) = "(\w+(?:\.\w+)*)"/g)];
  return constants.reduce((text, [, name, value]) => text.replaceAll(`\${${name}}`, value!), file);
}

/**
 * Keys no source can name. A key counts as used when it is written out, when a template starts it
 * (`a.b.${code}`), or when its last part is quoted and its parent is written somewhere, since the
 * two may be joined.
 */
function unusedKeys(keys: readonly string[], files: readonly string[]): string[] {
  const source = files.map(withConstants).join("\n");
  const written = new Set(source.match(/\w+(?:\.\w+)+/g));
  const starts = [...source.matchAll(/`(\w+\.[\w.]*)\$\{/g)].map(([, start]) => start!);
  const quoted = new Set([...source.matchAll(/["'`.](\w+)["'`]/g)].map(([, word]) => word));
  const named = new Set([...written, ...quoted]);
  const bases = new Set(keys.map((key) => key.replace(PLURAL, "")));
  return [...bases].filter((key) => {
    const dot = key.lastIndexOf(".");
    return (
      !written.has(key) &&
      !starts.some((start) => key.startsWith(start)) &&
      !(named.has(key.slice(0, dot)) && quoted.has(key.slice(dot + 1)))
    );
  });
}

const HOW_TO_FIX =
  "Delete these from every catalog. If one is used, write its key, or the start of it, in full.";

describe("catalog text", () => {
  it.each([
    ["is written out", 't("a.b.key")'],
    ["is started by a template", "t(`a.b.${code}`)"],
    ["is started mid-word by a template", "t(`a.b.k${rest}`)"],
    ["is started by a constant", 'const K = "a.b"; t(`${K}.${code}`)'],
    ["is joined from a parent and a last part", 'label("a.b", "key")'],
    ["is joined over two files", 'const parent = "a.b";', 'const part = "key";'],
  ])("counts a key as used when it %s", (_case, ...files) => {
    expect(unusedKeys(["a.b.key", "a.b.key_other", "a.b.key_ordinal_one"], files)).toEqual([]);
  });

  it("finds a key whose last word is only used for something else", () => {
    expect(unusedKeys(["a.b.pause_one"], ['t("a.play"); const icon = "pause";'])).toEqual([
      "a.b.pause",
    ]);
  });

  it("holds nothing the app cannot show", () => {
    expect(unusedKeys(keysOf(enUS), sourceFiles(SRC)), HOW_TO_FIX).toEqual([]);
  });
});
