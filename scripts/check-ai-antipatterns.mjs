#!/usr/bin/env node

/**
 * AI Antipattern Ratchet
 *
 * Scans the codebase for AI-specific code smells and compares counts against
 * a committed baseline. Fails if any pattern's count increased (ratchet).
 *
 * Usage:
 *   node scripts/check-ai-antipatterns.mjs            # check against baseline
 *   node scripts/check-ai-antipatterns.mjs --update   # regenerate baselines
 *   node scripts/check-ai-antipatterns.mjs --list     # print every occurrence (path:line  snippet)
 *   node scripts/check-ai-antipatterns.mjs --list=<pattern>   # one pattern only
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { walkFiles, DEFAULT_IGNORE_DIRS } from "./lib/repo-scan.mjs";
import { runCheck } from "./lib/fitness-check.mjs";
import { compare } from "./lib/ratchet.mjs";
import { read, write, resolvePath } from "./metrics-store.mjs";

const BASELINE_PATH = resolvePath("ai-antipattern-baselines", { root: process.cwd() });

/** File extensions to scan. */
export const SCAN_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs"]);

/**
 * Descriptions for each pattern — stored in the baseline JSON for humans.
 * @type {Record<string, string>}
 */
const PATTERN_DESCRIPTIONS = {
  magicTimeouts:
    "Magic numbers in setTimeout/setInterval (e.g. setTimeout(fn, 3000) without a named constant)",
  emptyCatch: "Empty or comment-only catch blocks that swallow errors silently",
  noopTestAssertions:
    "Test functions containing no recognized assertion call (expect()/assert()/verify()-named calls including helpers like assertKeysMatch(), t.assert.<method>(), a reachable throw, or the rls-route-sweep fixture.run() delegate)",
  hardcodedRoutes: "Hardcoded /api/... route strings instead of route constants (non-test files)",
  anyType: "TypeScript `as any` casts or `: any` type annotations (non-test files)",
  consoleLogs: "console.log() calls in production (non-test) source files",
  unusedParams: "Function parameters that look unused (not prefixed with _)",
  mockShapeMismatch:
    "Test mocks using .mockResolvedValue({}) or .mockReturnValue({}) with empty objects (likely missing required fields)",
  handRegisteredRoutes:
    "Hand-registered Fastify routes (fastify/app/instance/server .get/.post/.put/.patch/.delete/.route) outside registerEndpoint; excludes documented raw/transport exceptions (webhooks, MCP, SSE)",
  coldBuildAppPerTest:
    "A bare buildApp() call inside an it()/test() block in a file that also calls beforeAll() — the shared app is already paid for once; reassign a membership/lookup indirection instead",
};

/**
 * Documented pure raw/transport route files intentionally registered directly
 * on Fastify rather than through `registerEndpoint`:
 * - HMAC raw-body webhook receivers (`stripe-webhook.ts`, `webhooks.ts`, `remediation.ts`)
 * - MCP HTTP SDK transport using `reply.hijack()` (`mcp.ts`)
 * - SSE stream (`session-events.ts`)
 *
 * `services/reservations/src/routes/events.ts` stays counted because it also
 * defines REST `POST /presence` alongside its SSE `GET /stream` handler.
 */
const RAW_TRANSPORT_ROUTE_FILES = new Set([
  "services/reservations/src/routes/stripe-webhook.ts",
  "services/agent/src/routes/webhooks.ts",
  "services/agent/src/routes/remediation.ts",
  "services/agent/src/routes/mcp.ts",
  "services/agent/src/routes/guest-mcp.ts",
  "services/agent/src/routes/session-events.ts",
]);

const HAND_REGISTERED_ROUTE_RE =
  /\b(?:fastify|app|instance|server)\.(?:get|post|put|patch|delete|route)\s*(?:<|\()/g;

/**
 * Matches the bare `buildApp(` call identifier, word-bounded on both ends so
 * it does not match a differently-named wrapper that merely contains the
 * substring, such as `buildAppWithMembership(` (no boundary between "p" and
 * "W", both word characters) or `scopedBuildApp(` (no boundary between "d"
 * and "B"). Not global: used with RegExp#exec against one test-block slice
 * at a time, inside coldBuildAppPerTest's own loop.
 */
const COLD_BUILD_APP_RE = /\bbuildApp\s*\(/;

const JS_COMMENT_OR_STRING_RE =
  /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

function stripCommentsPreservingOffsets(content) {
  return content.replace(JS_COMMENT_OR_STRING_RE, (token) => {
    if (token.startsWith("/*") || token.startsWith("//")) {
      return token.replace(/[^\n]/g, " ");
    }
    return token;
  });
}

function isServiceRouteSourceFile(filePath) {
  const normalized = filePath.replace(/\\/g, "/");
  if (!/(?:^|\/)services\/[^/]+\/src\/.+\.ts$/.test(normalized)) return false;
  if (isTestFile(normalized)) return false;
  for (const exempt of RAW_TRANSPORT_ROUTE_FILES) {
    if (normalized === exempt || normalized.endsWith(`/${exempt}`)) return false;
  }
  return true;
}

/**
 * Walk a directory tree, yielding absolute file paths that match SCAN_EXTENSIONS.
 * Uses the shared repo-scan ignore list (node_modules, dist, generated, etc).
 *
 * @param {string} dir - Absolute directory path to walk
 * @returns {string[]}
 */
function collectFiles(dir) {
  const tracked = listTrackedFiles(dir);
  if (tracked) return tracked;
  console.warn(
    "warning: git ls-files unavailable; falling back to a filesystem walk (git-ignored files will be counted)"
  );
  return walkFiles(dir, { match: (name) => SCAN_EXTENSIONS.has(path.extname(name)) });
}

/**
 * Git-tracked files under `dir` that match SCAN_EXTENSIONS and are not inside
 * a shared ignore dir. Scoping to tracked files keeps git-ignored scratch
 * dirs from counting locally when CI (a clean checkout) never sees them.
 *
 * @param {string} dir - Absolute directory path
 * @returns {string[] | null} null when git is unavailable or `dir` is not in a repo
 */
function listTrackedFiles(dir) {
  let out;
  try {
    out = execFileSync("git", ["ls-files", "-z"], {
      cwd: dir,
      encoding: "utf-8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
  return out
    .split("\0")
    .filter((rel) => rel && SCAN_EXTENSIONS.has(path.extname(rel)))
    .filter(
      (rel) =>
        !rel
          .split("/")
          .slice(0, -1)
          .some((seg) => DEFAULT_IGNORE_DIRS.has(seg))
    )
    .map((rel) => path.join(dir, rel))
    .filter((abs) => fs.existsSync(abs) && fs.statSync(abs).isFile());
}

/** Returns true if the file path looks like a test file. */
function isTestFile(filePath) {
  const base = path.basename(filePath);
  return (
    base.includes(".test.") ||
    base.includes(".spec.") ||
    filePath.includes("__tests__") ||
    filePath.includes("/__mocks__/")
  );
}

/**
 * Count occurrences of a regex across content lines.
 * @param {string} content
 * @param {RegExp} regex - must have global flag
 * @returns {number}
 */
function countMatches(content, regex) {
  const matches = content.match(regex);
  return matches ? matches.length : 0;
}

/**
 * Recognizes an assertion call inside a test block's body. This is a
 * heuristic substring/regex rule, not a parser — it looks for one of three
 * independent signals, any of which is enough:
 *
 *   1. A call to `expect`, `assert`, `verify`, `t.assert` (node:test's
 *      `TestContext` namespace), or — as of #10147 — any identifier that
 *      merely *starts* with `expect`/`assert`/`verify`, e.g. a local
 *      `assertKeysMatch()` or an imported `expectBroken()`. vitest and
 *      node:test both fail a test on an uncaught throw, so a same-convention
 *      helper that throws on mismatch is a real assertion, not just a
 *      plausible-looking call.
 *   2. A bare `throw` statement reachable from the test body — e.g. the
 *      cross-service schema-contract tests' `compareSchema()` result
 *      feeding a hand-written `if (breaking.length > 0) throw new
 *      Error(...)`. An uncaught throw fails the test exactly like a failed
 *      `expect()` would, regardless of what raised it.
 *   3. `fixture.run(ctx)` specifically, matched narrowly on purpose: it is
 *      the one shape in this repo (`rls-route-sweep.integration.test.ts`)
 *      where a test's whole body delegates to a fixture object assembled in
 *      a *different* file (`rls-route-sweep.fixtures(.ts|-public.ts)`'s
 *      `ok()`/`notRls()` factories, which do call `expect()`/`expectBroken()`
 *      inside their `run()`). A generic "anything `.run(...)`" rule would
 *      hide real no-op tests elsewhere that happen to call an unrelated
 *      `.run()` method, so this does not generalize past the literal name.
 *
 * At issue-filing time (#10147) the `noopTestAssertions` baseline also carried
 * three "does not throw" smoke tests whose only coverage was an unhandled
 * `await app.ready()` rejection, left deliberately undecided pending this fix.
 * #10172 landed first and gave those three real, explicit `expect()`
 * assertions, so by the time this rule shipped there was nothing left to
 * decide for them — they are now covered by signal 1 like any other test.
 *
 * Known blind spots (intentional):
 *   - Other assertion libraries/styles (chai `.should`, `.to.equal(...)`
 *     chains, custom matcher DSLs) are not recognized.
 *   - A function merely *named* like an assertion (e.g. a guard helper
 *     `assertDefined()` that just returns a boolean instead of throwing)
 *     would false-positive — same risk the original literal-name rule
 *     already carried for a plain `assert` import. NOT a blind spot: a
 *     *variable* merely named like one (`const expected = []` then
 *     `expected.push(1)`) — the helper-name branch requires a direct call,
 *     no `.method` chain, so that case is excluded on purpose.
 *   - `throw` is anchored to statement position (after `;`, `{`, a newline,
 *     or the start of the block) specifically so it does NOT match the word
 *     inside a test's own quoted description — this repo has ~20 test names
 *     containing the bare word "throw" (e.g. "does not throw when ..."), and
 *     every one of them also has a real `expect()` elsewhere in its body, so
 *     today's count is unaffected either way. A throw statement written on
 *     the same line as other code with no `;`/`{`/newline before it (rare in
 *     this repo's formatting) would still be missed.
 *
 * @param {string} block - test block body text (as sliced by the caller)
 * @returns {boolean}
 */
// `expectTypeOf` / `assertType` are vitest's type-level assertions, enforced by
// tsc wherever a package's tsconfig includes its tests; the optional `<...>`
// admits a type argument before the call (`assertType<string>(value)`).
// The throw alternative is anchored to statement position (right after `;`,
// `{`, a newline, or the start of the block) so it can't fire on the bare
// word "throw" sitting inside a test's own quoted description, e.g.
// `it("does not throw when X", () => { render(<Foo />); })` — see #10147.
// The helper-name branch (`(?:expect|assert|verify)\w+\s*(…)?\(`) requires the
// call directly on that identifier — no `.chain` — so a same-convention
// *variable* that merely starts with one of these words (`const expected =
// []; expected.push(1)`) is not mistaken for a helper call; only the literal
// `expect`/`assert`/`verify`/`t.assert` branch allows a `.method` chain, for
// `assert.equal(...)` / `t.assert.ok(...)` / `expect(x).toBe(y)`.
const ASSERTION_CALL_RE =
  /\b(?:expect|assert|verify)(?:\.\w+)*\s*(?:<[^()]*>)?\s*\(|\b(?:expect|assert|verify)\w+\s*(?:<[^()]*>)?\s*\(|\bt\.assert(?:\.\w+)*\s*(?:<[^()]*>)?\s*\(|(?:^|[;{\n])\s*throw\b|\bfixture\.run\s*\(/;

export function blockHasAssertion(block) {
  return ASSERTION_CALL_RE.test(block);
}

/**
 * Modifiers that still declare a test block. An `it.each(...)` / `test.only(...)`
 * is a test and must be subject to the assertion check; `describe`, the
 * `beforeEach`/`afterAll` hooks, `test.step`, `test.use` and `test.setTimeout`
 * are containers, hooks or config calls and must NOT be.
 *
 * This is an allowlist rather than `\w+` on purpose: `(?:it|test)\.\w+\(` also
 * matches `test.describe(` and `test.beforeEach(`, which would have counted
 * every Playwright container and hook in `apps/*\/e2e/**` as an assertion-free
 * test (measured: 19 -> 88 findings, all of them spurious).
 */
const TEST_DECLARATION_MODIFIERS = [
  "each",
  "for",
  "concurrent",
  "sequential",
  "fails",
  "failing",
  "skip",
  "only",
  "todo",
  "runIf",
  "skipIf",
];

/**
 * Splits a test file into one segment per test declaration.
 *
 * Segment `i` runs from declaration `i` to the start of declaration `i+1` (the
 * last runs to end of file), which is what `noopTestAssertions` then tests for
 * an assertion call.
 *
 * Matches a bare `it(` / `test(` plus any chain of allowlisted modifiers
 * (`it.each(`, `test.only(`, `it.skip.each(`) and the tagged-template form
 * (``it.each`table` ``). Before #5462 only the bare form was matched, so 123
 * real declarations in this repo were structurally exempt from the ratchet —
 * an assertion-free `it.each` could be added without moving the count. Worse,
 * because those declarations were not split points their bodies were absorbed
 * into the PRECEDING segment, so an `expect()` inside an `it.each` made an
 * assertion-free plain `it()` above it read as asserting.
 *
 * Still a heuristic, not a parser. Known blind spot: a bare in-body modifier
 * call written at the start of a line (Playwright's `test.skip(cond, reason)`)
 * would be read as a declaration. There are zero such occurrences in this repo
 * today, and the leading `[ \t]*` keeps the match anchored to line starts.
 *
 * @param {string} content - full text of a test file
 * @returns {string[]} one segment per test declaration (empty when there are none)
 */
const TEST_BLOCK_SPLIT_RE = new RegExp(
  String.raw`(?:^|\n)[ \t]*(?:it|test)(?:\.(?:${TEST_DECLARATION_MODIFIERS.join("|")}))*[ \t]*[(\`]`,
  "g"
);

/**
 * Matches a `describe(` header (with the same modifier chain `it`/`test` allow),
 * used only by `coldBuildAppPerTest` to stop a test block early: see there for why.
 */
const DESCRIBE_SPLIT_RE = new RegExp(
  String.raw`(?:^|\n)[ \t]*describe(?:\.(?:${TEST_DECLARATION_MODIFIERS.join("|")}))*[ \t]*[(\`]`,
  "g"
);

export function splitTestBlocks(content) {
  // Segment 0 is the text before the first declaration — never a test block.
  return content.split(TEST_BLOCK_SPLIT_RE).slice(1);
}

/**
 * Pattern fragment matching a swallowed catch body: optional leading
 * whitespace, then zero or more (line comment | block comment), each with
 * its own trailing whitespace bound tightly to it. Deliberately NOT a
 * standalone `\s+` alternative repeated alongside the comment alternatives —
 * that shape (`(?:\s+|...)*`) lets the engine partition a single run of
 * whitespace in exponentially many ways once the overall match fails,
 * which is catastrophic backtracking (ReDoS) on any file with a `catch {`
 * that never resolves to a matching empty/comment-only body. Binding each
 * comment's trailing whitespace to itself removes the ambiguity: there is
 * exactly one way to consume any given run of whitespace.
 * Shared between isSwallowedCatchBody() and the emptyCatch scanner's
 * whole-match regex so the two definitions can never drift apart.
 */
const CATCH_BODY_CORE = String.raw`\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*`;

const SWALLOWED_CATCH_BODY_RE = new RegExp(`^${CATCH_BODY_CORE}$`);

/**
 * Recognizes a catch body that swallows the error: truly empty, only
 * whitespace, or containing only comments (line and/or block, any mix, any
 * amount of whitespace/newlines between them). A body containing any real
 * statement — including one that merely *follows* a comment, or one whose
 * only statement is `console.error(e)` — returns false. This is a
 * heuristic token scan, not a parser: it does not track brace nesting, so
 * a comment's own text (even one containing `{`, `}`, or the word "catch")
 * is consumed whole by the comment token and can't break the match or
 * bleed into a sibling catch block.
 *
 * Known blind spots (intentional, not fixed here):
 *   - A no-op statement that isn't a comment — e.g. a bare `;` empty
 *     statement, or `catch { void 0; }` — is real code by this heuristic
 *     and is NOT counted, even though it swallows the error just as
 *     completely as a comment does.
 *   - A trailing line comment on the body's last line with no newline
 *     after it (only possible if the closing `}` is on a later line with
 *     nothing else in between, which — because `//` already consumes to
 *     end of line — is vanishingly rare in real formatted code) requires a
 *     `\n` between the comment and end-of-body to match; see
 *     CATCH_BODY_CORE.
 *
 * @param {string} body - text between a catch block's `{` and `}`
 * @returns {boolean}
 */
export function isSwallowedCatchBody(body) {
  return SWALLOWED_CATCH_BODY_RE.test(body);
}

/** Max characters of source shown per occurrence in `--list` output. */
const SNIPPET_MAX = 110;

/**
 * Build one occurrence record for a match at `index` in `content`. `line` is
 * 1-based and is the line the match itself starts on.
 *
 * @param {string} file - absolute path
 * @param {string} content
 * @param {number} index - offset of the match start
 * @returns {{ file: string; line: number; snippet: string }}
 */
function occurrenceAt(file, content, index) {
  let line = 1;
  for (let i = content.indexOf("\n"); i !== -1 && i < index; i = content.indexOf("\n", i + 1)) {
    line++;
  }
  const lineStart = content.lastIndexOf("\n", index - 1) + 1;
  const lineEnd = content.indexOf("\n", index);
  const text = content.slice(lineStart, lineEnd === -1 ? undefined : lineEnd).trim();
  const snippet = text.length > SNIPPET_MAX ? `${text.slice(0, SNIPPET_MAX - 3)}...` : text;
  return { file, line, snippet };
}

/**
 * Reads `file`'s content, from `cache` if another scanner already read it
 * this run. Every scanner shares one cache per scan, so a file that several
 * patterns look at (most files, for most patterns) is read from disk once
 * instead of once per matching scanner (#11744: 30061 reads for one `scanAll`
 * over this repo, ~5500 distinct files).
 *
 * @param {string} file
 * @param {Map<string, string>} cache
 * @returns {string}
 */
function readCached(file, cache) {
  const cached = cache.get(file);
  if (cached !== undefined) return cached;
  const content = fs.readFileSync(file, "utf-8");
  cache.set(file, content);
  return content;
}

/**
 * Every match of global regex `re` across `files` as occurrence records.
 *
 * @param {string[]} files
 * @param {RegExp} re - must have global flag
 * @param {Map<string, string>} cache
 */
function regexOccurrences(files, re, cache) {
  const found = [];
  for (const f of files) {
    const content = readCached(f, cache);
    for (const m of content.matchAll(re)) found.push(occurrenceAt(f, content, m.index));
  }
  return found;
}

/** Pattern scanner implementations, keyed by pattern name. Each returns occurrences. */
const SCANNERS = {
  magicTimeouts(files, cache) {
    // setTimeout or setInterval with a literal number (not a variable/constant)
    return regexOccurrences(files, /\b(?:setTimeout|setInterval)\s*\([^,)]+,\s*\d+\s*\)/g, cache);
  },

  emptyCatch(files, cache) {
    // catch (e) {} / catch {}, or a body containing only comments — see
    // isSwallowedCatchBody() above for exactly what counts as "empty".
    const RE = new RegExp(String.raw`catch\s*(?:\([^)]*\))?\s*\{${CATCH_BODY_CORE}\}`, "g");
    return regexOccurrences(files, RE, cache);
  },

  noopTestAssertions(files, cache) {
    // Test files with it/test functions that contain no recognized assertion
    // call. See blockHasAssertion() above for exactly what counts.
    const found = [];
    for (const f of files.filter(isTestFile)) {
      const content = readCached(f, cache);
      // One segment per test declaration — see splitTestBlocks() for exactly
      // which forms count as a declaration. Segment i runs from declaration i
      // to the start of declaration i+1, mirroring splitTestBlocks().
      const decls = [...content.matchAll(TEST_BLOCK_SPLIT_RE)];
      decls.forEach((decl, i) => {
        const block = content.slice(
          decl.index + decl[0].length,
          decls[i + 1]?.index ?? content.length
        );
        if (blockHasAssertion(block)) return;
        // The match may start at the preceding "\n"; the declaration is on the next line.
        const declStart = decl.index + (decl[0].startsWith("\n") ? 1 : 0);
        found.push(occurrenceAt(f, content, declStart));
      });
    }
    return found;
  },

  hardcodedRoutes(files, cache) {
    // String literals starting with /api/ (route paths hardcoded in non-route-definition files)
    return regexOccurrences(
      files.filter((f) => !isTestFile(f)),
      /["'`]\/api\/[^"'`\s]+["'`]/g,
      cache
    );
  },

  anyType(files, cache) {
    // TypeScript `as any` casts or `: any` annotations (but not `// any`)
    return regexOccurrences(
      files.filter((f) => (f.endsWith(".ts") || f.endsWith(".tsx")) && !isTestFile(f)),
      /(?:as\s+any\b|:\s*any\b)/g,
      cache
    );
  },

  consoleLogs(files, cache) {
    return regexOccurrences(
      files.filter((f) => !isTestFile(f)),
      /\bconsole\.log\s*\(/g,
      cache
    );
  },

  unusedParams(files, cache) {
    // Function params that appear exactly once in the function signature
    // and are not prefixed with _ (heuristic: single-character non-underscore params
    // that don't appear in the function body).
    // Simplified: count arrow/regular functions with params named exactly like single chars
    // that have no usage — too complex for regex, so we count a safer proxy:
    // Parameters named `e`, `err`, `event`, `req`, `res`, `next` that appear only in signature
    // This is intentionally conservative to avoid false positives.
    const RE =
      /(?:function\s+\w*\s*\(|(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?\()[^)]*\b([a-z])\b[^)]*\)/g;
    const found = [];
    for (const f of files) {
      const content = readCached(f, cache);
      let match;
      RE.lastIndex = 0;
      while ((match = RE.exec(content)) !== null) {
        const param = match[1];
        // If the param appears only once total in the file, it's likely unused
        const paramRe = new RegExp(`\\b${param}\\b`, "g");
        const occurrences = countMatches(content, paramRe);
        if (occurrences === 1) {
          found.push(occurrenceAt(f, content, match.index));
        }
      }
    }
    return found;
  },

  mockShapeMismatch(files, cache) {
    // Test mocks using .mockResolvedValue({}) or .mockReturnValue({}) with empty objects
    return regexOccurrences(
      files.filter(isTestFile),
      /\.(?:mockResolvedValue|mockReturnValue)\s*\(\s*\{\s*\}\s*\)/g,
      cache
    );
  },

  handRegisteredRoutes(files, cache) {
    const found = [];
    for (const f of files.filter(isServiceRouteSourceFile)) {
      const content = readCached(f, cache);
      const stripped = stripCommentsPreservingOffsets(content);
      for (const m of stripped.matchAll(HAND_REGISTERED_ROUTE_RE)) {
        found.push(occurrenceAt(f, content, m.index));
      }
    }
    return found;
  },

  coldBuildAppPerTest(files, cache) {
    // A file that already pays for buildApp() once in a beforeAll() hook,
    // but still calls the bare `buildApp(` identifier again inside an
    // it()/test() block, pays a second cold Fastify boot for that one test
    // instead of reassigning a shared indirection (measured: ~200ms vs ~2ms
    // per test on this repo's route suites). A differently-named local
    // wrapper (e.g. `buildAppWithMembership(`) is not `buildApp(` itself, so
    // it is not flagged — see splitTestBlocks() for what counts as a test
    // block, and COLD_BUILD_APP_RE's \b for why `buildAppWithMembership(`
    // and `scopedBuildApp(` do not match the bare identifier.
    //
    // A test block runs from one it()/test() to the next, with no reset at a
    // `describe(` boundary in between. When the LAST it() of one describe has
    // no sibling it() until a later describe's own it(), that block swallows
    // the later describe's header and its beforeAll's own (correct,
    // once-per-suite) buildApp() call — a false positive, not a cold build
    // inside the earlier test. A `describe(` between blockStart and the next
    // it()/test() ends the block early so that sibling suite's setup is never
    // attributed to this test (#15541).
    const found = [];
    for (const f of files.filter(isTestFile)) {
      const content = readCached(f, cache);
      if (!/\bbeforeAll\s*\(/.test(content)) continue;
      const decls = [...content.matchAll(TEST_BLOCK_SPLIT_RE)];
      const describeStarts = [...content.matchAll(DESCRIBE_SPLIT_RE)].map((m) => m.index);
      decls.forEach((decl, i) => {
        const blockStart = decl.index + decl[0].length;
        let blockEnd = decls[i + 1]?.index ?? content.length;
        const nextDescribe = describeStarts.find((idx) => idx > blockStart && idx < blockEnd);
        if (nextDescribe !== undefined) blockEnd = nextDescribe;
        const block = content.slice(blockStart, blockEnd);
        const m = COLD_BUILD_APP_RE.exec(block);
        if (m) found.push(occurrenceAt(f, content, blockStart + m.index));
      });
    }
    return found;
  },
};

/** Valid pattern names, in report order. */
export const PATTERN_NAMES = Object.keys(SCANNERS);

/**
 * Scan for a single named pattern across the codebase root.
 *
 * @param {string} root - Absolute path to codebase root
 * @param {string} patternName - Key in SCANNERS
 * @returns {number} violation count
 */
export function scanForPattern(root, patternName) {
  const scanner = SCANNERS[patternName];
  if (!scanner) throw new Error(`Unknown pattern: ${patternName}`);
  const files = collectFiles(root);
  return scanner(files, new Map()).length;
}

/**
 * Scan all patterns and return the occurrences of each (file, 1-based line,
 * truncated snippet). Counts are `.length`.
 *
 * @param {string} root - Absolute path to codebase root
 * @returns {Record<string, Array<{ file: string; line: number; snippet: string }>>}
 */
export function scanOccurrences(root) {
  const files = collectFiles(root);
  // One cache shared across every scanner: most files are read by several
  // scanners (see readCached()), so this is the one call site that actually
  // avoids the repeat reads.
  const cache = new Map();
  return Object.fromEntries(
    Object.entries(SCANNERS).map(([name, scan]) => [name, scan(files, cache)])
  );
}

/**
 * Scan all patterns over an in-memory map of `{ filePath -> content }`.
 * Used by staged-delta pre-commit checks so HEAD vs. index content can be
 * scored with the exact same scanners without touching the filesystem or
 * adding git calls to this blobless-CI script.
 *
 * @param {Map<string, string>} contentMap
 * @returns {Record<string, number>}
 */
export function scanContents(contentMap) {
  const files = [...contentMap.keys()];
  const cache = new Map(contentMap);
  return Object.fromEntries(
    Object.entries(SCANNERS).map(([name, scan]) => [name, scan(files, cache).length])
  );
}

/**
 * Scan all patterns and return counts object.
 *
 * @param {string} root - Absolute path to codebase root
 * @returns {Record<string, number>}
 */
export function scanAll(root) {
  return Object.fromEntries(
    Object.entries(scanOccurrences(root)).map(([name, found]) => [name, found.length])
  );
}

/**
 * Compare current violation counts against a baseline object, via the shared
 * `lib/ratchet.mjs` compare() core (ADR-018 "Detect" stage). A pattern
 * regresses when its count rises above the baseline.
 *
 * @param {Record<string, number>} current
 * @param {{ patterns: Record<string, { count: number }> }} baseline
 * @returns {{ passed: boolean; regressions: Array<{ pattern: string; current: number; baseline: number }> }}
 */
export function compareWithBaseline(current, baseline) {
  const baselineCounts = Object.fromEntries(
    Object.entries(baseline.patterns ?? {}).map(([pattern, entry]) => [pattern, entry.count])
  );
  const { regressions } = compare(current, baselineCounts, { direction: "increase" });
  const mapped = regressions.map(({ metric, current: count, baseline: baselineCount }) => ({
    pattern: metric,
    current: count,
    baseline: baselineCount,
  }));
  return { passed: mapped.length === 0, regressions: mapped };
}

/**
 * Build a baseline object from current counts, adding descriptions.
 *
 * @param {Record<string, number>} counts
 * @returns {{ patterns: Record<string, { count: number; description: string }> }}
 */
export function buildBaseline(counts) {
  const patterns = {};
  for (const [name, count] of Object.entries(counts)) {
    patterns[name] = {
      count,
      description: PATTERN_DESCRIPTIONS[name] ?? `Pattern: ${name}`,
    };
  }
  // No timestamp: output must be a pure function of the counts so concurrent
  // branches regenerating the file with equal counts never conflict.
  return { patterns };
}

// ── CLI entry point ────────────────────────────────────────────────────────────

const isMain = process.argv[1] && process.argv[1].endsWith("check-ai-antipatterns.mjs");

/**
 * Reporting mode: print every occurrence as `path:line  snippet`, grouped by
 * pattern. Never compares against the baseline, so it always exits 0.
 *
 * @param {string} root
 * @param {string | null} only - pattern name, or null for all
 */
function printOccurrences(root, only) {
  const found = scanOccurrences(root);
  for (const name of only ? [only] : PATTERN_NAMES) {
    process.stdout.write(`\n${name} (${found[name].length})\n`);
    for (const { file, line, snippet } of found[name]) {
      process.stdout.write(`${path.relative(root, file)}:${line}  ${snippet}\n`);
    }
  }
}

if (isMain) {
  const UPDATE = process.argv.includes("--update");
  const listArg = process.argv.find((a) => a === "--list" || a.startsWith("--list="));
  const root = process.cwd();

  if (listArg !== undefined) {
    if (UPDATE) {
      console.error("ERROR: --list is a read-only report and cannot be combined with --update.");
      process.exit(1);
    }
    const only = listArg.includes("=") ? listArg.slice("--list=".length) : null;
    if (only !== null && !PATTERN_NAMES.includes(only)) {
      console.error(
        `ERROR: unknown pattern "${only}". Valid patterns: ${PATTERN_NAMES.join(", ")}`
      );
      process.exit(1);
    }
    printOccurrences(root, only);
    process.exit(0);
  }

  console.log("Scanning codebase for AI antipatterns...");
  const counts = scanAll(root);

  if (UPDATE) {
    const baseline = buildBaseline(counts);
    write("ai-antipattern-baselines", baseline, { root });
    console.log(`\nBaseline updated: ${BASELINE_PATH}`);
    for (const [name, data] of Object.entries(baseline.patterns)) {
      console.log(`  ${name}: ${data.count}`);
    }
    process.exit(0);
  }

  // Compare mode
  const baseline = read("ai-antipattern-baselines", { root });
  if (baseline === null) {
    console.error(`ERROR: Baseline not found at ${BASELINE_PATH}`);
    console.error("Run with --update to generate baselines.");
    process.exit(1);
  }
  const { regressions } = compareWithBaseline(counts, baseline);

  // Print per-pattern report
  console.log("\nPattern results:");
  for (const [name, count] of Object.entries(counts)) {
    const baseCount = baseline.patterns[name]?.count ?? 0;
    const delta = count - baseCount;
    const status = delta > 0 ? "FAIL" : delta < 0 ? "IMPROVED" : "OK";
    console.log(`  ${status.padEnd(8)} ${name}: ${count} (baseline: ${baseCount})`);
  }

  const exitCode = runCheck({
    name: "AI antipattern ratchet",
    findings: regressions,
    formatFinding: (r) => `${r.pattern}: ${r.baseline} → ${r.current} (+${r.current - r.baseline})`,
    passMessage: "\nAll patterns within baseline. No regressions detected.",
    failMessage: `\nREGRESSION: ${regressions.length} pattern(s) increased:`,
  });

  process.stdout.write(
    "\nTip: --list shows where each occurrence is (--list=<pattern> to narrow).\n"
  );

  if (exitCode !== 0) {
    console.log(
      "\nFix the violations above, or run with --update to commit new baselines after intentional cleanup."
    );
  }

  process.exit(exitCode);
}
