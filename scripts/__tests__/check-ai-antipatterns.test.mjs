import { test, expect, describe, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

describe("check-ai-antipatterns", () => {
  let tmpDir;
  let warnSpy;

  beforeEach(() => {
    // The temp fixtures are not git repositories, so the scanner warns that it
    // is walking the filesystem. afterEach fails on any other warning.
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-antipatterns-"));
    // Create a src directory by default
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const [message] of warnSpy.mock.calls) {
      expect(message).toContain("git ls-files unavailable");
    }
    warnSpy.mockRestore();
  });

  // ── scanForPattern ──────────────────────────────────────────────────────────

  describe("scanForPattern", () => {
    test("detects magic numbers in setTimeout", async () => {
      fs.writeFileSync(path.join(tmpDir, "src", "index.ts"), "setTimeout(fn, 3000);\n");
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "magicTimeouts");
      expect(count).toBeGreaterThanOrEqual(1);
    });

    test("does not flag named constant timeouts", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        "const DELAY = 3000;\nsetTimeout(fn, DELAY);\n"
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "magicTimeouts");
      expect(count).toBe(0);
    });

    test("detects empty catch blocks", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        "try { doSomething(); } catch (e) {}\n"
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "emptyCatch");
      expect(count).toBeGreaterThanOrEqual(1);
    });

    test("does not flag non-empty catch blocks", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        "try { doSomething(); } catch (e) { console.error(e); }\n"
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "emptyCatch");
      expect(count).toBe(0);
    });

    test("detects a catch body containing only a line comment", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        "try { doSomething(); } catch {\n  // Not JSON — fall through to plain message storage.\n}\n"
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "emptyCatch");
      expect(count).toBeGreaterThanOrEqual(1);
    });

    test("detects a catch(e) body containing only a block comment", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        "try { doSomething(); } catch (e) {\n  /* swallow intentionally */\n}\n"
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "emptyCatch");
      expect(count).toBeGreaterThanOrEqual(1);
    });

    test("detects a catch body mixing line and block comments", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        "try { doSomething(); } catch {\n  // first\n  /* second */\n  // third\n}\n"
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "emptyCatch");
      expect(count).toBeGreaterThanOrEqual(1);
    });

    test("does not flag a comment followed by a real statement", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        "try { doSomething(); } catch {\n  // ignore\n  reset();\n}\n"
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "emptyCatch");
      expect(count).toBe(0);
    });

    test("does not flag a body whose only statement is console.error(e)", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        "try { doSomething(); } catch (e) {\n  console.error(e);\n}\n"
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "emptyCatch");
      expect(count).toBe(0);
    });

    test("a comment containing a brace or the word catch does not break the match", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        "try { doSomething(); } catch {\n" +
          '  // pattern like this: catch (e) { "}" } is not a real block\n' +
          "}\n"
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "emptyCatch");
      expect(count).toBe(1);
    });

    test("a comment-laden empty catch does not spill into the next catch block", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        "try { a(); } catch {\n" +
          "  // has a brace: { and the word catch in it\n" +
          "}\n" +
          "try { b(); } catch (e) {\n" +
          "  doWork();\n" +
          "}\n"
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "emptyCatch");
      expect(count).toBe(1);
    });

    test("detects any type casts", async () => {
      fs.writeFileSync(path.join(tmpDir, "src", "index.ts"), "const x = value as any;\n");
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "anyType");
      expect(count).toBeGreaterThanOrEqual(1);
    });

    test("detects console.log in production code (non-test files)", async () => {
      fs.writeFileSync(path.join(tmpDir, "src", "service.ts"), 'console.log("debug info");\n');
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "consoleLogs");
      expect(count).toBeGreaterThanOrEqual(1);
    });

    test("does not flag console.log in test files", async () => {
      fs.writeFileSync(path.join(tmpDir, "src", "service.test.ts"), 'console.log("debug info");\n');
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "consoleLogs");
      expect(count).toBe(0);
    });

    test("does not flag hardcoded routes or any in test files, still flags source files", async () => {
      const body = 'inject({ url: "/api/v1/users" });\nconst x: any = 1;\n';
      fs.writeFileSync(path.join(tmpDir, "src", "routes.test.ts"), body);
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "hardcodedRoutes")).toBe(0);
      expect(scanForPattern(tmpDir, "anyType")).toBe(0);
      fs.writeFileSync(path.join(tmpDir, "src", "routes.ts"), body);
      expect(scanForPattern(tmpDir, "hardcodedRoutes")).toBe(1);
      expect(scanForPattern(tmpDir, "anyType")).toBe(1);
    });

    test("detects hardcoded API route strings", async () => {
      fs.writeFileSync(path.join(tmpDir, "src", "client.ts"), 'fetch("/api/v1/users");\n');
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "hardcodedRoutes");
      expect(count).toBeGreaterThanOrEqual(1);
    });

    test("does not flag a node:test file whose blocks assert via assert.equal()", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "add.test.js"),
        [
          'import { test } from "node:test";',
          'import assert from "node:assert/strict";',
          'test("adds numbers", () => {',
          "  assert.equal(1 + 1, 2);",
          "});",
          "",
        ].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "noopTestAssertions");
      expect(count).toBe(0);
    });

    test("flags a test block with neither expect() nor any assertion", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "widget.test.tsx"),
        ['test("renders without crashing", () => {', "  render(<Widget />);", "});", ""].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "noopTestAssertions");
      expect(count).toBe(1);
    });

    test("skips node_modules, dist, and generated directories", async () => {
      fs.mkdirSync(path.join(tmpDir, "node_modules", "pkg"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, "node_modules", "pkg", "index.ts"),
        "setTimeout(fn, 3000);\n"
      );
      fs.mkdirSync(path.join(tmpDir, "dist"), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, "dist", "index.js"), "setTimeout(fn, 3000);\n");
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      const count = scanForPattern(tmpDir, "magicTimeouts");
      expect(count).toBe(0);
    });
  });

  // ── blockHasAssertion ──────────────────────────────────────────────────────
  // Pure fixture-string tests for the classification noopTestAssertions relies
  // on — no filesystem, no shelling out to the whole check (issue #4197).

  describe("blockHasAssertion", () => {
    test("recognizes vitest expect()", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      expect(blockHasAssertion('"does a thing", () => { expect(1).toBe(1); }')).toBe(true);
    });

    test("recognizes a node:test block using assert.equal(...)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block = '"adds numbers", () => { assert.equal(1 + 1, 2); }';
      expect(blockHasAssertion(block)).toBe(true);
    });

    test("recognizes bare assert(...)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      expect(blockHasAssertion('"truthy check", () => { assert(result); }')).toBe(true);
    });

    test("recognizes the node:test TestContext form t.assert.ok(...)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block = '"context assert", (t) => { t.assert.ok(result); }';
      expect(blockHasAssertion(block)).toBe(true);
    });

    test("recognizes vitest's type-level expectTypeOf(...)", async () => {
      // Checked by tsc wherever the package's tsconfig includes its tests —
      // e.g. services/reservations/src/routes/venue-scope.types.test.ts, whose
      // assertions turn `pnpm typecheck` red when the inferred type is wrong.
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block =
        '"infers params", () => { expectTypeOf(req.params.id).toEqualTypeOf<string>(); }';
      expect(blockHasAssertion(block)).toBe(true);
    });

    test("recognizes vitest's assertType<T>(...)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      expect(blockHasAssertion('"narrows", () => { assertType<string>(value); }')).toBe(true);
    });

    test("does not recognize a block with neither expect() nor any assertion", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block = '"renders without crashing", () => { render(<Widget />); }';
      expect(blockHasAssertion(block)).toBe(false);
    });

    test("flags a genuinely empty, comment-only test body (#10147)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block = '"not yet implemented", () => {\n  // TODO: write this test\n}';
      expect(blockHasAssertion(block)).toBe(false);
    });

    test("recognizes a same-name-convention helper that throws on failure, e.g. assertKeysMatch (#10147)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block = '"schemas match", () => { assertKeysMatch("User", zodKeys, jsonKeys); }';
      expect(blockHasAssertion(block)).toBe(true);
    });

    test("recognizes an expect-prefixed helper, e.g. expectBroken (#10147)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block = '"denied", async () => { expectBroken(res, "label", ctx); }';
      expect(blockHasAssertion(block)).toBe(true);
    });

    test("recognizes a throw statement reachable from the test body, e.g. compareSchema's drift guard (#10147)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block =
        '"has no breaking changes", () => {\n' +
        "  const { breaking } = compareSchema(schemaId, base, schemaObj);\n" +
        "  if (breaking.length > 0) {\n" +
        '    throw new Error("Breaking schema changes detected");\n' +
        "  }\n" +
        "}";
      expect(blockHasAssertion(block)).toBe(true);
    });

    test("recognizes the rls-route-sweep fixture.run delegate (#10147)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block = '"[ok] tables", async () => { await fixture.run(ctx); }';
      expect(blockHasAssertion(block)).toBe(true);
    });

    test("does not mistake the word 'throw' in a test's own description for a throw statement (#10147)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block =
        '"does not throw when onSigninCallback prop is not provided", () => {\n' +
        "  render(<Foo />);\n" +
        "}";
      expect(blockHasAssertion(block)).toBe(false);
    });

    test("does not mistake a method call on a variable merely named like an assertion helper, e.g. expected.push(...) (#10147)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block = '"builds a list", () => { const expected = []; expected.push(1); }';
      expect(blockHasAssertion(block)).toBe(false);
    });

    test("does not mistake assertions.push(...) for an assertion call (#10147)", async () => {
      const { blockHasAssertion } = await import("../check-ai-antipatterns.mjs");
      const block = '"collects things", () => { const assertions = []; assertions.push(1); }';
      expect(blockHasAssertion(block)).toBe(false);
    });
  });

  // ── isSwallowedCatchBody ────────────────────────────────────────────────────
  // Pure fixture-string tests for the classification emptyCatch relies on —
  // no filesystem, no shelling out to the whole check (issue #5464).

  describe("isSwallowedCatchBody", () => {
    test("recognizes a truly empty body", async () => {
      const { isSwallowedCatchBody } = await import("../check-ai-antipatterns.mjs");
      expect(isSwallowedCatchBody("")).toBe(true);
    });

    test("recognizes a body of only whitespace/newlines", async () => {
      const { isSwallowedCatchBody } = await import("../check-ai-antipatterns.mjs");
      expect(isSwallowedCatchBody("\n  \n")).toBe(true);
    });

    test("recognizes a body of only a line comment", async () => {
      const { isSwallowedCatchBody } = await import("../check-ai-antipatterns.mjs");
      expect(isSwallowedCatchBody("\n  // ignore this error\n")).toBe(true);
    });

    test("recognizes a body of only a block comment", async () => {
      const { isSwallowedCatchBody } = await import("../check-ai-antipatterns.mjs");
      expect(isSwallowedCatchBody("\n  /* ignore this error */\n")).toBe(true);
    });

    test("recognizes a body mixing line and block comments", async () => {
      const { isSwallowedCatchBody } = await import("../check-ai-antipatterns.mjs");
      expect(isSwallowedCatchBody("\n  // a\n  /* b */\n  // c\n")).toBe(true);
    });

    test("does not recognize a comment followed by a real statement", async () => {
      const { isSwallowedCatchBody } = await import("../check-ai-antipatterns.mjs");
      expect(isSwallowedCatchBody("\n  // ignore\n  reset();\n")).toBe(false);
    });

    test("does not recognize a body whose only statement is console.error(e)", async () => {
      const { isSwallowedCatchBody } = await import("../check-ai-antipatterns.mjs");
      expect(isSwallowedCatchBody("\n  console.error(e);\n")).toBe(false);
    });

    test("does not break on a comment containing a brace or the word catch", async () => {
      const { isSwallowedCatchBody } = await import("../check-ai-antipatterns.mjs");
      expect(isSwallowedCatchBody('\n  // catch { "}" } is not real code\n')).toBe(true);
    });
  });

  // ── splitTestBlocks ─────────────────────────────────────────────────────────
  // The other half of noopTestAssertions: which text counts as "one test
  // block" at all. A declaration this never splits on is structurally exempt
  // from the assertion check — it can never be flagged, however empty it is.
  // Pure fixture-string tests, same rationale as blockHasAssertion above.

  describe("splitTestBlocks", () => {
    test("splits on a plain it(...) declaration", async () => {
      const { splitTestBlocks } = await import("../check-ai-antipatterns.mjs");
      const src = ['it("a", () => {});', 'it("b", () => {});'].join("\n");
      expect(splitTestBlocks(src)).toHaveLength(2);
    });

    test("splits on it.each(table)(...) — the curried parameterized form", async () => {
      const { splitTestBlocks } = await import("../check-ai-antipatterns.mjs");
      const src = 'it.each([[1], [2]])("case %i", (n) => {});';
      expect(splitTestBlocks(src)).toHaveLength(1);
    });

    test("splits on the it.each`table` tagged-template form", async () => {
      const { splitTestBlocks } = await import("../check-ai-antipatterns.mjs");
      const src = ["it.each`", "  a", "  ${1}", '`("case $a", ({ a }) => {});'].join("\n");
      expect(splitTestBlocks(src)).toHaveLength(1);
    });

    test.each([
      ["it.skip", 'it.skip("a", () => {});'],
      ["it.only", 'it.only("a", () => {});'],
      ["it.todo", 'it.todo("a", () => {});'],
      ["it.fails", 'it.fails("a", () => {});'],
      ["it.concurrent", 'it.concurrent("a", () => {});'],
      ["it.sequential", 'it.sequential("a", () => {});'],
      ["it.for", 'it.for([1, 2])("a", (n) => {});'],
      ["test.skip", 'test.skip("a", () => {});'],
      ["test.only", 'test.only("a", () => {});'],
      ["test.concurrent", 'test.concurrent("a", () => {});'],
      ["chained it.skip.each", 'it.skip.each([[1]])("a", (n) => {});'],
    ])("splits on %s — a real test declaration", async (_label, src) => {
      const { splitTestBlocks } = await import("../check-ai-antipatterns.mjs");
      expect(splitTestBlocks(src)).toHaveLength(1);
    });

    test.each([
      ["describe", 'describe("group", () => {});'],
      ["test.describe", 'test.describe("group", () => {});'],
      ["describe.each", 'describe.each([[1]])("group", (n) => {});'],
      ["test.beforeEach", "test.beforeEach(async ({ page }) => {});"],
      ["test.afterAll", "test.afterAll(() => {});"],
      ["test.step", 'test.step("does a thing", () => {});'],
      ["test.use", 'test.use({ locale: "en" });'],
      ["test.setTimeout", "test.setTimeout(60000);"],
    ])("does not split on %s — a container, hook or config call", async (_label, src) => {
      const { splitTestBlocks } = await import("../check-ai-antipatterns.mjs");
      expect(splitTestBlocks(src)).toHaveLength(0);
    });

    test("does not split on a substring match such as submitTest(", async () => {
      const { splitTestBlocks } = await import("../check-ai-antipatterns.mjs");
      expect(splitTestBlocks('submitTest("a");\nawaitIt("b");')).toHaveLength(0);
    });
  });

  // ── noopTestAssertions: modifier blind spot (#5462) ──────────────────────────
  // Before this fix the block splitter matched only a bare `it(` / `test(`, so
  // every `it.each` / `it.skip` / `test.only` declaration in the repo (123 of
  // them) was structurally invisible to the ratchet: an assertion-free
  // parameterized test could be added and the count would not move.

  describe("noopTestAssertions — parameterized and modified declarations", () => {
    test("flags an it.each block that asserts nothing", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "each.test.js"),
        ['it.each([[1], [2]])("case %i", (n) => {', "  render(n);", "});", ""].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "noopTestAssertions")).toBe(1);
    });

    test("does not flag an it.each block that does assert", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "each.test.js"),
        ['it.each([[1], [2]])("case %i", (n) => {', "  expect(n).toBeTruthy();", "});", ""].join(
          "\n"
        )
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "noopTestAssertions")).toBe(0);
    });

    test("flags an assertion-free test.only block", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "only.test.js"),
        ['test.only("renders", () => {', "  render(<Widget />);", "});", ""].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "noopTestAssertions")).toBe(1);
    });

    test("an assertion inside a following it.each no longer masks a bare it() above it", async () => {
      // The splitter's segments run to the NEXT declaration. While `it.each`
      // was not a split point, its body was absorbed into the preceding
      // segment, so its expect() made the assertion-free it() above read as
      // asserting.
      fs.writeFileSync(
        path.join(tmpDir, "src", "mask.test.js"),
        [
          'it("renders without crashing", () => {',
          "  render(<Widget />);",
          "});",
          "",
          'it.each([[1]])("case %i", (n) => {',
          "  expect(n).toBe(1);",
          "});",
          "",
        ].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "noopTestAssertions")).toBe(1);
    });

    test("a Playwright describe container with hooks contributes no findings", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "e2e.spec.ts"),
        [
          'test.describe("suite", () => {',
          "  test.beforeEach(async ({ page }) => {",
          '    await page.goto("/");',
          "  });",
          "",
          '  test("loads", async ({ page }) => {',
          '    await expect(page).toHaveTitle("x");',
          "  });",
          "});",
          "",
        ].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "noopTestAssertions")).toBe(0);
    });
  });

  // ── scanAll ─────────────────────────────────────────────────────────────────

  describe("scanAll", () => {
    test("returns counts for all patterns", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        ["setTimeout(fn, 3000);", "try { x(); } catch (e) {}", "const y = val as any;"].join("\n") +
          "\n"
      );
      const { scanAll } = await import("../check-ai-antipatterns.mjs");
      const counts = scanAll(tmpDir);
      expect(counts).toHaveProperty("magicTimeouts");
      expect(counts).toHaveProperty("emptyCatch");
      expect(counts).toHaveProperty("anyType");
      expect(counts.magicTimeouts).toBeGreaterThanOrEqual(1);
      expect(counts.emptyCatch).toBeGreaterThanOrEqual(1);
      expect(counts.anyType).toBeGreaterThanOrEqual(1);
    });

    test("reads each file from disk once, not once per scanner (#11744)", async () => {
      // Each line below is matched by a different ALL-files or non-test-files
      // scanner (magicTimeouts, emptyCatch, unusedParams, hardcodedRoutes,
      // anyType, consoleLogs), so an unoptimized scan re-reads this file six
      // times; a cached scan reads it once. The magicTimeouts/emptyCatch
      // triggers are built from parts, like the `--list` tests below, so this
      // file's own source doesn't count as a ratchet hit.
      const content = [
        ["setTimeout(fn,", "1000);"].join(" "),
        ["try { risky();", "} catch (e)", "{}"].join(" "),
        'fetch("/api/widgets");',
        "const y: any = 1;",
        'console.log("x");',
      ].join("\n");
      for (let i = 0; i < 5; i++) {
        fs.writeFileSync(path.join(tmpDir, "src", `file${i}.ts`), content);
      }
      const { scanAll } = await import("../check-ai-antipatterns.mjs");
      const original = fs.readFileSync;
      let calls = 0;
      fs.readFileSync = (...args) => {
        calls++;
        return original(...args);
      };
      try {
        scanAll(tmpDir);
      } finally {
        fs.readFileSync = original;
      }
      expect(calls).toBe(5);
    });
  });

  // ── --list (#10149) ─────────────────────────────────────────────────────────

  describe("--list", () => {
    // Built from parts so this file's own source doesn't count as a ratchet hit.
    const EMPTY_CATCH = ["try { x(); } catch (e)", "{}"].join(" ");
    const MAGIC_TIMEOUT = ["setTimeout(fn,", "3000);"].join(" ");
    const SCRIPT = path.resolve(import.meta.dirname, "..", "check-ai-antipatterns.mjs");
    const run = (...args) =>
      spawnSync(process.execPath, [SCRIPT, ...args], { cwd: tmpDir, encoding: "utf-8" });

    test("scanOccurrences reports the declaration's own line for noopTestAssertions", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "a.test.ts"),
        [
          'import { it, expect } from "vitest";',
          "",
          'it("asserts", () => {',
          "  expect(1).toBe(1);",
          "});",
          "",
          'it("has no assertion", () => {',
          "  doThing();",
          "});",
        ].join("\n") + "\n"
      );
      const { scanOccurrences } = await import("../check-ai-antipatterns.mjs");
      const found = scanOccurrences(tmpDir).noopTestAssertions;
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ line: 7 });
      expect(found[0].file).toBe(path.join(tmpDir, "src", "a.test.ts"));
      expect(found[0].snippet).toBe('it("has no assertion", () => {');
    });

    test("scanOccurrences lengths equal scanAll counts", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "index.ts"),
        [MAGIC_TIMEOUT, EMPTY_CATCH, "const y = val as any;"].join("\n") + "\n"
      );
      const { scanOccurrences, scanAll } = await import("../check-ai-antipatterns.mjs");
      const counts = scanAll(tmpDir);
      const found = scanOccurrences(tmpDir);
      for (const [name, count] of Object.entries(counts)) {
        expect(found[name]).toHaveLength(count);
      }
    });

    test("prints path:line rows grouped by pattern and exits 0", () => {
      fs.writeFileSync(path.join(tmpDir, "src", "index.ts"), `ok();\n${EMPTY_CATCH}\n`);
      const result = run("--list");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("emptyCatch");
      expect(result.stdout).toMatch(/src\/index\.ts:2 {2}try \{ x\(\); \} catch/);
    });

    test("--list=<pattern> narrows to one pattern", () => {
      fs.writeFileSync(path.join(tmpDir, "src", "index.ts"), `${MAGIC_TIMEOUT}\n${EMPTY_CATCH}\n`);
      const result = run("--list=emptyCatch");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("src/index.ts:2");
      expect(result.stdout).not.toContain("magicTimeouts");
    });

    test("--list=<unknown> exits non-zero and lists valid names", () => {
      const result = run("--list=nope");
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("nope");
      expect(result.stderr).toContain("emptyCatch");
    });

    test("--list with --update exits non-zero and does not write a baseline", () => {
      const result = run("--list", "--update");
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/--list.*--update|--update.*--list/);
      expect(fs.existsSync(path.join(tmpDir, "metrics"))).toBe(false);
    });

    test("--list does not mutate the baseline file", () => {
      const baselineDir = path.join(tmpDir, "metrics");
      fs.mkdirSync(baselineDir, { recursive: true });
      const baselineFile = path.join(baselineDir, "ai-antipattern-baselines.json");
      fs.writeFileSync(baselineFile, '{"patterns":{}}\n');
      run("--list");
      expect(fs.readFileSync(baselineFile, "utf-8")).toBe('{"patterns":{}}\n');
    });

    test("truncates long snippets to 110 chars", () => {
      const long = "x".repeat(300);
      fs.writeFileSync(path.join(tmpDir, "src", "index.ts"), `${EMPTY_CATCH} // ${long}\n`);
      const row = run("--list=emptyCatch")
        .stdout.split("\n")
        .find((l) => l.includes("src/index.ts:1"));
      expect(row.split("  ")[1].length).toBeLessThanOrEqual(110);
    });

    test("default output hints at --list", () => {
      fs.mkdirSync(path.join(tmpDir, "metrics"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, "metrics", "ai-antipattern-baselines.json"),
        '{"patterns":{}}\n'
      );
      const result = run();
      expect(result.stdout).toContain("--list");
    });
  });

  // ── handRegisteredRoutes ────────────────────────────────────────────────────

  describe("handRegisteredRoutes", () => {
    test("counts hand-registered fastify routes with or without generic type parameters", async () => {
      const routesDir = path.join(tmpDir, "services", "demo", "src", "routes");
      fs.mkdirSync(routesDir, { recursive: true });
      fs.writeFileSync(
        path.join(routesDir, "items.ts"),
        [
          "export const routes = async (fastify) => {",
          '  fastify.get("/items", async () => []);',
          '  fastify.post<{ Body: { name: string } }>("/items", async () => ({}));',
          '  app.patch("/items/:id", async () => ({}));',
          "  // fastify.delete('/ignored-comment', async () => ({}));",
          "  registerEndpoint(fastify, itemsEndpoints.list, { handler: async () => ({ data: [] }) });",
          "};",
        ].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "handRegisteredRoutes")).toBe(3);
    });

    test("excludes documented raw/transport exception files and test files", async () => {
      const resRoutes = path.join(tmpDir, "services", "reservations", "src", "routes");
      const agentRoutes = path.join(tmpDir, "services", "agent", "src", "routes");
      fs.mkdirSync(resRoutes, { recursive: true });
      fs.mkdirSync(agentRoutes, { recursive: true });
      fs.writeFileSync(
        path.join(resRoutes, "stripe-webhook.ts"),
        'fastify.post("/api/v1/stripe/webhook", async () => ({}));\n'
      );
      fs.writeFileSync(
        path.join(agentRoutes, "webhooks.ts"),
        'fastify.post("/github", async () => ({}));\n'
      );
      fs.writeFileSync(
        path.join(agentRoutes, "remediation.ts"),
        'fastify.post("/remediation", async () => ({}));\n'
      );
      fs.writeFileSync(
        path.join(agentRoutes, "mcp.ts"),
        'fastify.post("/mcp", async () => ({}));\nfastify.get("/mcp", notAllowed);\n'
      );
      fs.writeFileSync(
        path.join(agentRoutes, "session-events.ts"),
        'fastify.get("/:id/events", async () => ({}));\n'
      );
      fs.writeFileSync(
        path.join(resRoutes, "items.test.ts"),
        'fastify.get("/test", async () => ({}));\n'
      );
      // Outside services/ should not count
      fs.writeFileSync(path.join(tmpDir, "src", "client.ts"), 'app.get("/api/v1/items");\n');
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "handRegisteredRoutes")).toBe(0);
    });

    test("ignores block comments and trailing comments with fastify route calls", async () => {
      const routesDir = path.join(tmpDir, "services", "demo", "src", "routes");
      fs.mkdirSync(routesDir, { recursive: true });
      fs.writeFileSync(
        path.join(routesDir, "docs.ts"),
        [
          "/*",
          ' * fastify.get("/in-block", handler)',
          " */",
          "registerEndpoint(fastify, def, {",
          '  handler: async () => ({}), // replaces fastify.post("/old", handler)',
          "});",
        ].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "handRegisteredRoutes")).toBe(0);
    });
  });

  // ── coldBuildAppPerTest ─────────────────────────────────────────────────────
  // Fixture bodies below spell the real-world call as `BUILD_APP + "(...)"`,
  // not the literal identifier, so this file's own committed source never
  // contains the contiguous substring the scanner looks for — only the file
  // it writes to tmpDir (and scans at runtime) does. Without this, every
  // fixture here would itself count as a hit against the real repo scan
  // (and the staged pre-commit ratchet, which diffs this file's own content).
  const BUILD_APP = ["build", "App"].join("");

  describe("coldBuildAppPerTest", () => {
    test("flags a bare call to the helper inside it() in a file that also has beforeAll", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "routes.test.ts"),
        [
          'describe("Routes", () => {',
          `  beforeAll(async () => { app = await ${BUILD_APP}({ logger: false }); });`,
          '  it("returns 403 for an outsider", async () => {',
          `    const scopedApp = await ${BUILD_APP}({ logger: false, venueMembershipLookup: lookup });`,
          "  });",
          "});",
        ].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "coldBuildAppPerTest")).toBe(1);
    });

    test("does not flag the beforeAll hook that builds the shared app", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "routes.test.ts"),
        [
          'describe("Routes", () => {',
          `  beforeAll(async () => { app = await ${BUILD_APP}({ logger: false }); });`,
          '  it("returns 200", async () => { await app.inject({ method: "GET", url: "/" }); });',
          "});",
        ].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "coldBuildAppPerTest")).toBe(0);
    });

    test("does not flag a differently-named wrapper such as a membership-scoped helper", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "routes.test.ts"),
        [
          'describe("Routes", () => {',
          `  beforeAll(async () => { app = await ${BUILD_APP}({ logger: false }); });`,
          `  function ${BUILD_APP}WithMembership(lookup) { currentLookup = lookup; return app; }`,
          '  it("returns 403", async () => {',
          `    const scopedApp = ${BUILD_APP}WithMembership(lookup);`,
          "  });",
          "});",
        ].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "coldBuildAppPerTest")).toBe(0);
    });

    test("does not flag the helper inside it() in a file with no beforeAll (a standalone per-test build)", async () => {
      fs.writeFileSync(
        path.join(tmpDir, "src", "routes.test.ts"),
        [
          'describe("Routes", () => {',
          '  it("returns 200", async () => {',
          `    const app = await ${BUILD_APP}({ logger: false });`,
          "  });",
          "});",
        ].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "coldBuildAppPerTest")).toBe(0);
    });

    test("does not flag a sibling describe's own beforeAll build as the previous test's cold build", async () => {
      // The last it() of "Routes A" has no next it()/test() declaration until
      // "Routes B"'s own it(), so a naive slice from A's it() to B's it() swallows
      // B's unrelated `describe(` header and its beforeAll's own helper call,
      // misreading B's correct once-per-suite build as a cold build inside A's test.
      fs.writeFileSync(
        path.join(tmpDir, "src", "routes.test.ts"),
        [
          'describe("Routes A", () => {',
          `  beforeAll(async () => { app = await ${BUILD_APP}({ logger: false }); });`,
          '  it("returns 200", async () => { await app.inject({ method: "GET", url: "/" }); });',
          "});",
          "",
          'describe("Routes B", () => {',
          `  beforeAll(async () => { app = await ${BUILD_APP}({ logger: false, services: { other } }); });`,
          '  it("returns 201", async () => { await app.inject({ method: "POST", url: "/" }); });',
          "});",
        ].join("\n")
      );
      const { scanForPattern } = await import("../check-ai-antipatterns.mjs");
      expect(scanForPattern(tmpDir, "coldBuildAppPerTest")).toBe(0);
    });
  });

  // ── compareWithBaseline ──────────────────────────────────────────────────────
  // Adapter-specific assertions only — compareWithBaseline delegates to the
  // shared `lib/ratchet.mjs` compare() core, whose comparator edge cases
  // (thresholds, direction, missing-baseline handling) are covered in
  // ratchet.test.mjs. These confirm the pattern→baseline.count extraction
  // and the { pattern, current, baseline } shape this file's CLI relies on.

  describe("compareWithBaseline", () => {
    test("returns no regressions when counts match or decreased vs baseline", async () => {
      const { compareWithBaseline } = await import("../check-ai-antipatterns.mjs");
      const baseline = { patterns: { magicTimeouts: { count: 5 }, emptyCatch: { count: 2 } } };

      expect(compareWithBaseline({ magicTimeouts: 5, emptyCatch: 2 }, baseline).passed).toBe(true);
      expect(compareWithBaseline({ magicTimeouts: 3, emptyCatch: 1 }, baseline).passed).toBe(true);
    });

    test("detects a regression when count increased, mapped to pattern/current/baseline", async () => {
      const { compareWithBaseline } = await import("../check-ai-antipatterns.mjs");
      const current = { magicTimeouts: 8, emptyCatch: 2 };
      const baseline = { patterns: { magicTimeouts: { count: 5 }, emptyCatch: { count: 2 } } };

      const result = compareWithBaseline(current, baseline);
      expect(result.passed).toBe(false);
      expect(result.regressions).toEqual([{ pattern: "magicTimeouts", current: 8, baseline: 5 }]);
    });

    test("treats a pattern absent from the baseline as a baseline count of 0", async () => {
      const { compareWithBaseline } = await import("../check-ai-antipatterns.mjs");
      const baseline = { patterns: {} };

      expect(compareWithBaseline({ newPattern: 3 }, baseline).passed).toBe(false);
      expect(compareWithBaseline({ newPattern: 0 }, baseline).passed).toBe(true);
    });
  });

  // ── buildBaseline ────────────────────────────────────────────────────────────

  describe("buildBaseline", () => {
    test("builds baseline with descriptions for all patterns", async () => {
      const { buildBaseline } = await import("../check-ai-antipatterns.mjs");
      const counts = { magicTimeouts: 5, emptyCatch: 2 };
      const result = buildBaseline(counts);
      expect(result).toHaveProperty("patterns");
      expect(result.patterns.magicTimeouts).toMatchObject({
        count: 5,
        description: expect.any(String),
      });
      expect(result.patterns.emptyCatch).toMatchObject({
        count: 2,
        description: expect.any(String),
      });
    });

    test("is byte-identical across runs with unchanged counts (no timestamp)", async () => {
      vi.useFakeTimers();
      try {
        const { buildBaseline } = await import("../check-ai-antipatterns.mjs");
        const counts = { magicTimeouts: 5, emptyCatch: 2 };
        vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
        const first = JSON.stringify(buildBaseline(counts));
        vi.setSystemTime(new Date("2026-06-01T00:00:00Z"));
        const second = JSON.stringify(buildBaseline(counts));
        expect(second).toBe(first);
        expect(buildBaseline(counts)).not.toHaveProperty("generatedAt");
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
