import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  extractTranslationKeys,
  findKeyCoverageGaps,
  compareToAllowlist,
} from "../check-i18n-key-coverage.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "check-i18n-key-coverage.mjs");
const CATALOGS = "apps/hospitality/src/i18n/catalogs";

let root;

function write(rel, content) {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, typeof content === "string" ? content : JSON.stringify(content, null, 2));
}

function run(...args) {
  try {
    const stdout = execFileSync("node", [SCRIPT, "--root", root, ...args], { encoding: "utf-8" });
    return { code: 0, stdout };
  } catch (error) {
    return { code: error.status, stdout: String(error.stdout) };
  }
}

function seedCatalogs({ enUS, esMX, frCA }) {
  write(`${CATALOGS}/en-US.json`, enUS);
  write(`${CATALOGS}/es-MX.json`, esMX);
  write(`${CATALOGS}/fr-CA.json`, frCA);
  write(`${CATALOGS}/en-GB.json`, {});
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "i18n-key-coverage-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("extractTranslationKeys", () => {
  it("finds static keys and reports dynamic ones separately", () => {
    const source = [
      'const a = t("shell.skip");',
      "const b = t(`plain.template`);",
      "const c = t(`dyn.${name}`);",
      "const d = t(keyVar);",
      "const e = i18n.t('single.quoted', { count: 2 });",
      'const f = format("not.a.key");',
    ].join("\n");
    const { keys, dynamicCount } = extractTranslationKeys(source);
    expect([...keys].sort()).toEqual(["plain.template", "shell.skip", "single.quoted"]);
    expect(dynamicCount).toBe(2);
  });
});

describe("findKeyCoverageGaps", () => {
  it("reports a used key missing from en-US and a key a required locale lacks", () => {
    seedCatalogs({
      enUS: { a: { one: "1", two: "2" } },
      esMX: { a: { one: "uno" } },
      frCA: { a: { one: "un", two: "deux" } },
    });
    write("apps/hospitality/src/Page.tsx", 't("a.one"); t("a.missing");');
    const { gaps } = findKeyCoverageGaps(root);
    expect(gaps).toEqual(
      expect.arrayContaining([
        { file: "apps/hospitality/src/Page.tsx", key: "a.missing" },
        { file: `${CATALOGS}/es-MX.json`, key: "a.two" },
      ])
    );
    expect(gaps).toHaveLength(2);
  });

  it("treats a plural base key as present when plural forms exist", () => {
    seedCatalogs({
      enUS: { n: { item_one: "1", item_other: "many" } },
      esMX: { n: { item_one: "1", item_many: "x", item_other: "o" } },
      frCA: { n: { item_one: "1", item_other: "o" } },
    });
    write("apps/hospitality/src/Page.tsx", 't("n.item", { count });');
    expect(findKeyCoverageGaps(root).gaps).toEqual([]);
  });

  it("treats a key as present when only ordinal plural forms exist", () => {
    seedCatalogs({
      enUS: { v: { back_ordinal_one: "1st", back_ordinal_other: "nth" } },
      esMX: { v: { back_ordinal_other: "n" } },
      frCA: { v: { back_ordinal_one: "1er", back_ordinal_other: "n" } },
    });
    write("apps/hospitality/src/Page.tsx", 't("v.back", { ordinal: true, count });');
    expect(findKeyCoverageGaps(root).gaps).toEqual([]);
  });

  it("ignores test files", () => {
    seedCatalogs({ enUS: { a: "x" }, esMX: { a: "x" }, frCA: { a: "x" } });
    write("apps/hospitality/src/Page.test.tsx", 't("nope.nothing");');
    expect(findKeyCoverageGaps(root).gaps).toEqual([]);
  });
});

describe("compareToAllowlist", () => {
  const gap = { file: "f.tsx", key: "k.one" };
  it("passes allowlisted gaps", () => {
    expect(compareToAllowlist([gap], { "f.tsx": ["k.one"] })).toEqual({ fresh: [], stale: [] });
  });
  it("fails a new key in an already-allowlisted file", () => {
    const other = { file: "f.tsx", key: "k.two" };
    expect(compareToAllowlist([gap, other], { "f.tsx": ["k.one"] }).fresh).toEqual([other]);
  });
  it("flags allowlist entries that are no longer gaps", () => {
    expect(compareToAllowlist([], { "f.tsx": ["k.one"] }).stale).toEqual([
      { file: "f.tsx", key: "k.one" },
    ]);
  });
});

describe("CLI", () => {
  const allowlist = () => join(root, "allowlist.json");

  it("exits 1 naming file, key and count for a missing key", () => {
    seedCatalogs({ enUS: { a: "x" }, esMX: { a: "x" }, frCA: { a: "x" } });
    write("apps/hospitality/src/Page.tsx", 't("a"); t("gone.key"); t(`dyn.${x}`);');
    write("allowlist.json", {});
    const result = run("--allowlist", allowlist());
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("apps/hospitality/src/Page.tsx");
    expect(result.stdout).toContain("gone.key");
    expect(result.stdout).toContain("1 new");
    expect(result.stdout).toContain("no check: dynamic");
  });

  it("exits 0 once the gap is allowlisted, and 1 again for a new key in that file", () => {
    seedCatalogs({ enUS: { a: "x" }, esMX: { a: "x" }, frCA: { a: "x" } });
    write("apps/hospitality/src/Page.tsx", 't("gone.key");');
    write("allowlist.json", { "apps/hospitality/src/Page.tsx": ["gone.key"] });
    expect(run("--allowlist", allowlist()).code).toBe(0);

    write("apps/hospitality/src/Page.tsx", 't("gone.key"); t("gone.other");');
    const result = run("--allowlist", allowlist());
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("gone.other");
  });

  it("--update regenerates the allowlist from current gaps", () => {
    seedCatalogs({ enUS: { a: "x" }, esMX: { a: "x" }, frCA: { a: "x" } });
    write("apps/hospitality/src/Page.tsx", 't("gone.key");');
    write("allowlist.json", {});
    expect(run("--allowlist", allowlist(), "--update").code).toBe(0);
    expect(JSON.parse(readFileSync(allowlist(), "utf-8"))).toEqual({
      "apps/hospitality/src/Page.tsx": ["gone.key"],
    });
    expect(run("--allowlist", allowlist()).code).toBe(0);
  });
});
