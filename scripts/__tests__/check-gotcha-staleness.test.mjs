import { describe, it, expect } from "vitest";
import {
  extractEntries,
  extractPathRefs,
  findStaleCandidates,
  formatReport,
  collectFindings,
} from "../check-gotcha-staleness.mjs";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "check-gotcha-staleness.mjs");
const sh = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });

const makeRepo = (files) => {
  const dir = mkdtempSync(join(tmpdir(), "gotcha-"));
  sh(dir, "init", "-q");
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  sh(dir, "add", "-A");
  return dir;
};

const snapshot = (dir, rel = "") =>
  readdirSync(join(dir, rel)).flatMap((n) => {
    if (n === ".git") return [];
    const r = join(rel, n);
    return statSync(join(dir, r)).isDirectory()
      ? snapshot(dir, r)
      : [[r, readFileSync(join(dir, r), "utf8")]];
  });

const SAMPLE = [
  "# Known gotchas",
  "",
  "> A header quote that is not an entry.",
  "",
  "- **First trap** uses `scripts/real.mjs` (#1).",
  "  Continuation line with `scripts/gone.mjs`.",
  "- **Second trap**, pinned by `scripts/__tests__/real.test.mjs`.",
  "  - nested bullet belongs to the second entry",
  "- **Third trap** mentions `docs/<slug>/x.md` and `src/**/*.ts` only.",
].join("\n");

describe("extractEntries", () => {
  it("splits top-level bullets, keeping continuation and nested lines", () => {
    const entries = extractEntries(SAMPLE, "x.md");
    expect(entries.map((e) => e.line)).toEqual([5, 7, 9]);
    expect(entries[0].text).toContain("scripts/gone.mjs");
    expect(entries[1].text).toContain("nested bullet");
    expect(entries[0].file).toBe("x.md");
  });
});

describe("extractPathRefs", () => {
  it("skips bare extensions", () => {
    expect(extractPathRefs("`.tsx` and `.md`")).toEqual([]);
  });

  it("returns backticked file paths, skipping globs and placeholders", () => {
    expect(extractPathRefs("`a/b.mjs` `src/**/*.ts` `docs/<s>/x.md` `foo()` `x.json:12`")).toEqual([
      "a/b.mjs",
      "x.json",
    ]);
  });
});

describe("findStaleCandidates", () => {
  const tracked = new Set(["scripts/real.mjs", "scripts/__tests__/real.test.mjs"]);
  const entries = extractEntries(SAMPLE, "x.md");
  const findings = findStaleCandidates(entries, tracked);

  it("flags a cited path that no longer exists", () => {
    expect(findings).toContainEqual(
      expect.objectContaining({ kind: "missing-path", line: 5, ref: "scripts/gone.mjs" })
    );
  });

  it("flags an entry already pinned by an existing test as shrinkable", () => {
    expect(findings).toContainEqual(
      expect.objectContaining({
        kind: "pinned-by-test",
        line: 7,
        ref: "scripts/__tests__/real.test.mjs",
      })
    );
  });

  it("does not flag live paths or entries with only globs/placeholders", () => {
    expect(findings.filter((f) => f.line === 9)).toEqual([]);
    expect(findings.some((f) => f.ref === "scripts/real.mjs")).toBe(false);
  });

  it("does not treat tsconfig.test.json as a test file", () => {
    const [e] = extractEntries("- pinned `tsconfig.test.json`", "y.md");
    expect(findStaleCandidates([e], new Set(["tsconfig.test.json"]))).toEqual([]);
  });

  it("resolves a bare basename against tracked files", () => {
    const [e] = extractEntries("- uses `real.test.mjs`", "y.md");
    expect(findStaleCandidates([e], tracked)).toEqual([]);
  });
});

describe("formatReport", () => {
  it("reports and never claims to delete", () => {
    const out = formatReport([{ kind: "missing-path", file: "x.md", line: 5, ref: "a.mjs" }]);
    expect(out).toContain("x.md:5");
    expect(out).toContain("report only");
    expect(formatReport([])).toContain("No stale candidates");
  });
});

describe("CLI against a temp repo", () => {
  it("reports findings, exits 0 and leaves every file untouched", () => {
    const dir = makeRepo({
      "scripts/real.test.mjs": "",
      ".claude/rules/gotchas.md": [
        "- **a** cites `scripts/gone.mjs`.",
        "- **b** pinned by `scripts/real.test.mjs`.",
      ].join("\n"),
    });
    const before = snapshot(dir);
    const out = execFileSync("node", [CLI, dir], { encoding: "utf8" });
    expect(out).toContain(".claude/rules/gotchas.md:1 [missing-path] scripts/gone.mjs");
    expect(out).toContain(".claude/rules/gotchas.md:2 [pinned-by-test] scripts/real.test.mjs");
    expect(snapshot(dir)).toEqual(before);
    expect(sh(dir, "status", "--porcelain")).toMatch(/^A /m);
    expect(sh(dir, "diff", "--stat")).toBe("");
  });

  it("does not throw without a .claude/rules directory", () => {
    const dir = makeRepo({ "README.md": "x" });
    expect(collectFindings(dir)).toEqual([]);
  });
});

describe("path matching", () => {
  it("reports a deleted index.ts even when another index.ts exists", () => {
    const [e] = extractEntries("- uses `packages/a/src/index.ts`", "y.md");
    const tracked = new Set(["packages/b/src/index.ts"]);
    expect(findStaleCandidates([e], tracked)).toContainEqual(
      expect.objectContaining({ kind: "missing-path", ref: "packages/a/src/index.ts" })
    );
  });

  it("accepts a path-boundary suffix of a tracked file", () => {
    const [e] = extractEntries("- uses `src/index.ts`", "y.md");
    expect(findStaleCandidates([e], new Set(["packages/a/src/index.ts"]))).toEqual([]);
  });
});
