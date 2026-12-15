import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { compareToAllowlist, findEscapeHatches } from "../check-ts-escape-hatches.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "check-ts-escape-hatches.mjs");
const ALLOWLIST = "scripts/ts-escape-hatches-allowlist.json";
const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Builds a throwaway repo root with the given files (path -> text). */
function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "ts-escape-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function run(root, ...flags) {
  const result = spawnSync("node", [SCRIPT, "--root", root, ...flags], { encoding: "utf-8" });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

const CLEAN = "export const a: number = 1;\n";
const ONE_ANY = "export const a = 1 as any;\n";

describe("findEscapeHatches", () => {
  it("flags as any, : any, @ts-ignore and undescribed @ts-expect-error with line and kind", () => {
    const text = [
      "const a = x as any;",
      "const f = (p: any) => p;",
      "// @ts-ignore",
      "const b = 1;",
      "// @ts-expect-error",
      "const c = 2;",
    ].join("\n");
    expect(findEscapeHatches(text)).toEqual([
      { line: 1, kind: "as-any" },
      { line: 2, kind: "any-annotation" },
      { line: 3, kind: "ts-ignore" },
      { line: 5, kind: "ts-expect-error-undescribed" },
    ]);
  });

  it("accepts @ts-expect-error with a description", () => {
    expect(findEscapeHatches("// @ts-expect-error legacy lib has no types\nconst a = 1;")).toEqual(
      []
    );
  });

  it("ignores any in plain comments and identifiers like company", () => {
    expect(findEscapeHatches("// cast as any is bad\nconst company: string = 'x';")).toEqual([]);
  });

  it("still finds a real escape hatch after a `//` inside an earlier string literal", () => {
    const line = 'const u = "https://a.b"; const v = x as any;';
    expect(findEscapeHatches(line)).toEqual([{ line: 1, kind: "as-any" }]);
  });

  it("scans the code after a leading block comment on the same line", () => {
    const line = "/* note */ const v = x as any;";
    expect(findEscapeHatches(line)).toEqual([{ line: 1, kind: "as-any" }]);
  });

  it("ignores as-any and any-annotation text inside string literals", () => {
    const line = 'const s = "do not use as any"; const t: string = "no : any here";';
    expect(findEscapeHatches(line)).toEqual([]);
  });
});

describe("compareToAllowlist", () => {
  const current = { "a.ts": { "as-any": 2 } };

  it("reports growth beyond the recorded count", () => {
    expect(compareToAllowlist(current, { "a.ts": { "as-any": 1 } }).violations).toHaveLength(1);
  });

  it("reports an entry that could shrink", () => {
    expect(compareToAllowlist(current, { "a.ts": { "as-any": 3 } }).shrinkable).toHaveLength(1);
  });

  it("treats an unlisted file as allowing zero", () => {
    expect(compareToAllowlist(current, {}).violations).toHaveLength(1);
  });
});

describe("check-ts-escape-hatches CLI", () => {
  it("passes a clean file and an allowlisted file at its recorded count", () => {
    const root = fixture({
      "services/x/src/clean.ts": CLEAN,
      "packages/y/src/old.ts": ONE_ANY,
      [ALLOWLIST]: JSON.stringify({ files: { "packages/y/src/old.ts": { "as-any": 1 } } }),
    });
    expect(run(root).code).toBe(0);
  });

  it("fails a new as any in a clean file, naming file, line and kind", () => {
    const root = fixture({ "services/x/src/new.ts": `${CLEAN}${ONE_ANY}`, [ALLOWLIST]: "{}" });
    const result = run(root);
    expect(result.code).toBe(1);
    expect(result.out).toContain("services/x/src/new.ts:2");
    expect(result.out).toContain("as-any");
  });

  it("fails a new one in an allowlisted file beyond its recorded count", () => {
    const root = fixture({
      "packages/y/src/old.ts": `${ONE_ANY}${ONE_ANY}`,
      [ALLOWLIST]: JSON.stringify({ files: { "packages/y/src/old.ts": { "as-any": 1 } } }),
    });
    expect(run(root).code).toBe(1);
  });

  it("ignores test files", () => {
    const root = fixture({
      "services/x/src/a.test.ts": ONE_ANY,
      "services/x/src/__tests__/b.ts": ONE_ANY,
      "services/x/src/clean.ts": CLEAN,
      [ALLOWLIST]: "{}",
    });
    expect(run(root).code).toBe(0);
  });

  it("fails when an entry could shrink and has not", () => {
    const root = fixture({
      "packages/y/src/old.ts": CLEAN,
      [ALLOWLIST]: JSON.stringify({ files: { "packages/y/src/old.ts": { "as-any": 1 } } }),
    });
    const result = run(root);
    expect(result.code).toBe(1);
    expect(result.out).toContain("--update");
  });

  it("fails when zero files are scanned", () => {
    const root = fixture({ [ALLOWLIST]: "{}" });
    const result = run(root);
    expect(result.code).toBe(1);
    expect(result.out).toContain("scanned 0 files");
  });

  it("--update shrinks the allowlist and prints the delta", () => {
    const root = fixture({
      "packages/y/src/old.ts": CLEAN,
      [ALLOWLIST]: JSON.stringify({ files: { "packages/y/src/old.ts": { "as-any": 1 } } }),
    });
    const result = run(root, "--update");
    expect(result.code).toBe(0);
    expect(result.out).toContain("packages/y/src/old.ts");
    expect(JSON.parse(readFileSync(join(root, ALLOWLIST), "utf-8")).files).toEqual({});
  });

  it("--update refuses to grow an existing allowlist", () => {
    const root = fixture({ "services/x/src/new.ts": ONE_ANY, [ALLOWLIST]: "{}" });
    const result = run(root, "--update");
    expect(result.code).toBe(1);
    expect(JSON.parse(readFileSync(join(root, ALLOWLIST), "utf-8")).files ?? {}).toEqual({});
  });

  it("--update creates the allowlist when none exists", () => {
    const root = fixture({ "services/x/src/new.ts": ONE_ANY });
    expect(run(root, "--update").code).toBe(0);
    expect(JSON.parse(readFileSync(join(root, ALLOWLIST), "utf-8")).files).toEqual({
      "services/x/src/new.ts": { "as-any": 1 },
    });
  });
});
