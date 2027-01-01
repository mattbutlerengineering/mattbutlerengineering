/**
 * Guard for #12072: committed `.only(`, `.skip(`/`.todo(` without an `#<issue>`
 * reference, and nonzero `retries` in test configs. Existing hits are tolerated
 * only through the ratchet allowlist, per rule and file with a count (ADR-061).
 */

import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyAllowlist,
  findMissingReasons,
  scanConfig,
  scanTestFile,
} from "../check-test-hygiene.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "check-test-hygiene.mjs");

const CLEAN = `describe("x", () => {\n  it("works", () => {});\n});\n`;
const ONLY = `describe("x", () => {\n  it.only("works", () => {});\n});\n`;
const BARE_SKIP = `describe("x", () => {\n  it.skip("works", () => {});\n});\n`;
const BARE_TODO = `describe("x", () => {\n  it.todo("works");\n});\n`;
const SKIP_SAME_LINE = `it.skip("works", () => {}); // #123\n`;
const SKIP_PREV_LINE = `// blocked on #456\nit.skip("works", () => {});\n`;
const SKIP_FAR_COMMENT = `// blocked on #456\n\nit.skip("works", () => {});\n`;

const rules = (findings) => findings.map((f) => f.rule);

describe("scanTestFile", () => {
  it("passes a clean file", () => {
    expect(scanTestFile("a.test.ts", CLEAN)).toEqual([]);
  });

  it("flags a committed .only(", () => {
    expect(rules(scanTestFile("a.test.ts", ONLY))).toEqual(["only"]);
    expect(rules(scanTestFile("a.test.ts", `describe.only("x", () => {});\n`))).toEqual(["only"]);
  });

  it("flags a .skip( or .todo( with no issue reference", () => {
    expect(rules(scanTestFile("a.test.ts", BARE_SKIP))).toEqual(["skip-without-issue"]);
    expect(rules(scanTestFile("a.test.ts", BARE_TODO))).toEqual(["skip-without-issue"]);
  });

  it("accepts an issue reference on the same or previous line", () => {
    expect(scanTestFile("a.test.ts", SKIP_SAME_LINE)).toEqual([]);
    expect(scanTestFile("a.test.ts", SKIP_PREV_LINE)).toEqual([]);
  });

  it("rejects an issue reference two lines away", () => {
    expect(rules(scanTestFile("a.test.ts", SKIP_FAR_COMMENT))).toEqual(["skip-without-issue"]);
  });
});

// Built with a placeholder so this file does not itself read as a prose test.
const readsDoc = (extra = "") =>
  `import { readFileSync } from "node:fs";\n${extra}const doc = readFileSync("docs/guide.MD", "utf-8");\n`.replace(
    ".MD",
    ".md"
  );

describe("prose-only rule (ADR-085)", () => {
  it("flags a test that reads a markdown file and runs no code", () => {
    expect(rules(scanTestFile("scripts/__tests__/a.test.mjs", readsDoc()))).toEqual(["prose-only"]);
  });

  it("allows a test that imports code outside __tests__", () => {
    const text = readsDoc(`import { parse } from "../parse.mjs";\n`);
    expect(scanTestFile("scripts/__tests__/a.test.mjs", text)).toEqual([]);
  });

  it("allows a workspace or alias import", () => {
    for (const spec of ["@mbe/types", "@/data/x", "@mattbutlerengineering/rialto"]) {
      const text = readsDoc(`import { x } from "${spec}";\n`);
      expect(scanTestFile("scripts/__tests__/a.test.mjs", text)).toEqual([]);
    }
  });

  it("allows a sibling import outside __tests__", () => {
    const text = readsDoc(`import { x } from "./x";\n`);
    expect(scanTestFile("apps/a/src/x.test.ts", text)).toEqual([]);
  });

  it("still flags a test whose only relative import is a helper inside __tests__", () => {
    const text = readsDoc(`import { x } from "./helpers.mjs";\n`);
    expect(rules(scanTestFile("scripts/__tests__/a.test.mjs", text))).toEqual(["prose-only"]);
  });

  it("allows a test that starts a process or imports dynamically", () => {
    const spawns = readsDoc(`import { execFileSync } from "node:child_process";\n`);
    const dynamic = `${readsDoc()}await import(join(root, "x.mjs"));\n`;
    expect(scanTestFile("scripts/__tests__/a.test.mjs", spawns)).toEqual([]);
    expect(scanTestFile("scripts/__tests__/a.test.mjs", dynamic)).toEqual([]);
  });

  it("allows a test that also reads a code or config file", () => {
    for (const file of [".github/workflows/ci.yml", "package.json", "src/app.ts", "a.sh"]) {
      const text = `${readsDoc()}readFileSync("${file}", "utf-8");\n`;
      expect(scanTestFile("scripts/__tests__/a.test.mjs", text)).toEqual([]);
    }
  });

  it("allows a test that requires code or fetches", () => {
    for (const run of [`require("../parse.js");`, `r("../p.cjs");`, `await fetch(url);`]) {
      expect(scanTestFile("scripts/__tests__/a.test.mjs", `${readsDoc()}${run}\n`)).toEqual([]);
    }
  });

  it("ignores a markdown path that is never read", () => {
    const text = `expect(isDoc("docs/guide.MD")).toBe(true);\n`.replace(".MD", ".md");
    expect(scanTestFile("scripts/__tests__/a.test.mjs", text)).toEqual([]);
  });
});

describe("grandfather-colocation rule (AGENTS.md § Testing & Validation)", () => {
  it("flags a colocated test file inside a fully __tests__/-based package", () => {
    expect(rules(scanTestFile("packages/agent-core/src/utils.test.ts", CLEAN))).toEqual([
      "grandfather-colocation",
    ]);
    expect(rules(scanTestFile("tools/cli/src/commands/issue.test.ts", CLEAN))).toEqual([
      "grandfather-colocation",
    ]);
  });

  it("allows the same file once it lives under __tests__/", () => {
    expect(scanTestFile("packages/agent-core/src/__tests__/utils.test.ts", CLEAN)).toEqual([]);
    expect(scanTestFile("tools/cli/src/commands/__tests__/issue.test.ts", CLEAN)).toEqual([]);
  });

  it("does not flag a colocated test in a package outside the grandfather clause", () => {
    expect(scanTestFile("packages/types/src/x.test.ts", CLEAN)).toEqual([]);
    expect(scanTestFile("apps/hospitality/src/x.test.ts", CLEAN)).toEqual([]);
  });
});

describe("scanConfig", () => {
  it("passes retries: 0 and a config with no retries", () => {
    expect(scanConfig("playwright.config.ts", "export default { retries: 0 };\n")).toEqual([]);
    expect(scanConfig("vitest.config.ts", "export default {};\n")).toEqual([]);
  });

  it("flags a literal nonzero or computed retries value", () => {
    expect(rules(scanConfig("playwright.config.ts", "export default { retries: 2 };\n"))).toEqual([
      "retries",
    ]);
    expect(
      rules(
        scanConfig("playwright.config.ts", "export default { retries: process.env.CI ? 2 : 0 };\n")
      )
    ).toEqual(["retries"]);
  });
});

describe("applyAllowlist", () => {
  const f = (rule, file) => ({ rule, file, message: "m" });

  it("passes when counts match the allowlist", () => {
    const result = applyAllowlist([f("only", "a.test.ts")], { only: { "a.test.ts": 1 } });
    expect(result).toEqual({ newViolations: [], staleEntries: [] });
  });

  it("fails a violation beyond the recorded count", () => {
    const result = applyAllowlist([f("only", "a.test.ts"), f("only", "a.test.ts")], {
      only: { "a.test.ts": 1 },
    });
    expect(result.newViolations).toHaveLength(1);
  });

  it("fails a violation with no allowlist entry", () => {
    expect(applyAllowlist([f("only", "a.test.ts")], {}).newViolations).toHaveLength(1);
  });

  it("fails a stale count that is now lower", () => {
    const result = applyAllowlist([f("only", "a.test.ts")], { only: { "a.test.ts": 3 } });
    expect(result.staleEntries).toEqual([
      { rule: "only", file: "a.test.ts", recorded: 3, actual: 1 },
    ]);
  });

  it("fails an entry whose file no longer has any hit", () => {
    const result = applyAllowlist([], { only: { "a.test.ts": 1 } });
    expect(result.staleEntries).toHaveLength(1);
  });
});

describe("CLI", () => {
  const dirs = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function fixture(files, allowlist) {
    const root = mkdtempSync(join(tmpdir(), "test-hygiene-"));
    dirs.push(root);
    mkdirSync(join(root, "scripts"));
    writeFileSync(join(root, "scripts", "test-hygiene-allowlist.json"), JSON.stringify(allowlist));
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return root;
  }

  function run(root) {
    try {
      const stdout = execFileSync("node", [SCRIPT, "--root", root], { encoding: "utf-8" });
      return { code: 0, stdout };
    } catch (error) {
      return { code: error.status, stdout: `${error.stdout}${error.stderr}` };
    }
  }

  it("passes a clean tree", () => {
    expect(run(fixture({ "pkg/a.test.ts": CLEAN }, {})).code).toBe(0);
  });

  it("fails a new .only(", () => {
    expect(run(fixture({ "pkg/a.test.ts": ONLY }, {})).code).toBe(1);
  });

  it("fails a new bare skip", () => {
    expect(run(fixture({ "pkg/a.test.ts": BARE_SKIP }, {})).code).toBe(1);
  });

  it("passes a skip with an issue reference", () => {
    expect(run(fixture({ "pkg/a.test.ts": SKIP_SAME_LINE }, {})).code).toBe(0);
  });

  it("passes an allowlisted hit and fails one beyond its count", () => {
    const allow = { "skip-without-issue": { "pkg/a.test.ts": 1 } };
    expect(run(fixture({ "pkg/a.test.ts": BARE_SKIP }, allow)).code).toBe(0);
    expect(run(fixture({ "pkg/a.test.ts": `${BARE_SKIP}${BARE_SKIP}` }, allow)).code).toBe(1);
  });

  it("fails a stale allowlist count", () => {
    const allow = { "skip-without-issue": { "pkg/a.test.ts": 2 } };
    expect(run(fixture({ "pkg/a.test.ts": BARE_SKIP }, allow)).code).toBe(1);
  });

  it("ignores node_modules and non-test files", () => {
    const root = fixture({ "node_modules/x/a.test.ts": ONLY, "pkg/a.ts": ONLY }, {});
    expect(run(root).code).toBe(0);
  });

  it("scans playwright and vitest configs for retries", () => {
    const root = fixture(
      { "apps/web/playwright.config.ts": "export default { retries: 2 };\n" },
      {}
    );
    expect(run(root).code).toBe(1);
  });
});

describe("prose-only allowlist reasons", () => {
  const allow = { "prose-only": { "a.test.mjs": 1, "b.test.mjs": 1 } };

  it("names each prose-only entry that has no reason", () => {
    const reasons = {
      "prose-only": { "a.test.mjs": "guards a heartbeat line", "b.test.mjs": " " },
    };
    expect(findMissingReasons(allow, reasons)).toEqual([
      { rule: "prose-only", file: "b.test.mjs" },
    ]);
  });

  it("asks no reason of the other rules", () => {
    expect(findMissingReasons({ only: { "a.test.mjs": 1 } }, {})).toEqual([]);
  });
});
