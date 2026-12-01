import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it, expect } from "vitest";
import enUS from "./catalogs/en-US.json";
import esMX from "./catalogs/es-MX.json";
import frCA from "./catalogs/fr-CA.json";

type Tree = { [key: string]: string | Tree };

/** Dotted leaf path -> string, for one catalog subtree. */
function leaves(tree: Tree, prefix = ""): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>(
    (acc, [key, value]) =>
      typeof value === "string"
        ? { ...acc, [`${prefix}${key}`]: value }
        : { ...acc, ...leaves(value, `${prefix}${key}.`) },
    {}
  );
}

const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]!).sort();

const baseKeys = (all: Record<string, string>): string[] => [
  ...new Set(Object.keys(all).map((key) => key.replace(/_(zero|one|two|few|many|other)$/, ""))),
];

const source = leaves(enUS.formChat as Tree);
const COMPONENTS = resolve(import.meta.dirname, "../components");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.|fixture/.test(name) ? [path] : [];
  });
}

/** Every `formChat.*` key (or key prefix, for template keys) the app source names. */
function usedKeys(): string[] {
  const text = sourceFiles(COMPONENTS)
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  return [...new Set([...text.matchAll(/["`](formChat\.[A-Za-z0-9_.]+)/g)].map((m) => m[1]!))];
}

describe("formChat catalogs", () => {
  it.each([
    ["es-MX", esMX],
    ["fr-CA", frCA],
  ])("%s has exactly the en-US keys, each with the same placeholders", (_tag, catalog) => {
    const translated = leaves(catalog.formChat as Tree);
    // es-MX and fr-CA carry the extra `_many` plural form; the script checks forms per locale.
    expect(baseKeys(translated)).toEqual(baseKeys(source));
    for (const [key, text] of Object.entries(translated)) {
      expect(text.trim(), key).not.toBe("");
      const base = source[key] ?? source[key.replace(/_many$/, "_other")]!;
      expect(placeholders(text), key).toEqual(placeholders(base));
    }
  });

  it("every formChat key the source names exists in en-US, es-MX and fr-CA", () => {
    const used = usedKeys();
    expect(used.length).toBeGreaterThan(20);
    for (const catalog of [enUS, esMX, frCA]) {
      const all = leaves(catalog as Tree);
      for (const raw of used) {
        // A template key such as `formChat.example.${form}` is captured up to its last dot.
        const key = raw.replace(/\.$/, "");
        const known = Object.keys(all).some(
          (path) => path === key || path.startsWith(`${key}.`) || path.startsWith(`${key}_`)
        );
        expect(known, key).toBe(true);
      }
    }
  });

  it("reuses the shared onboarding filled keys instead of duplicating them", () => {
    expect(Object.keys(source).filter((key) => /filled(Tag|Group)/.test(key))).toEqual([]);
    expect(enUS.onboarding.chat.filledTag).toBeTruthy();
    expect(enUS.onboarding.chat.filledGroup).toBeTruthy();
  });

  it("es-MX calls a guest an invitado, as the rest of the catalog does", () => {
    const text = Object.values(leaves(esMX.formChat as Tree)).join("\n");
    expect(text).not.toMatch(/huésped/i);
  });

  it("fr-CA addresses staff formally (vous), as the rest of the catalog does", () => {
    const text = Object.values(leaves(frCA.formChat as Tree)).join("\n");
    expect(text).not.toMatch(/\b(tu|toi|ton|ta|tes)\b|Déplace-|\bnote une\b/i);
  });
});
