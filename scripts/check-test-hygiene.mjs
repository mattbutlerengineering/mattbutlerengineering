#!/usr/bin/env node

/**
 * Architecture fitness test: test files and test configs follow four hygiene
 * rules. Decision: docs/adr/ADR-061-coverage-floors-only-rise.md (Enforcement).
 *
 * Rules (the identifier in parentheses is what the allowlist records):
 *   - only: no committed `.only(` in `**\/*.test.{ts,tsx,mjs}`.
 *   - skip-without-issue: every `.skip(` / `.todo(` carries an `#<issue>`
 *     reference on the same or the previous line.
 *   - prose-only (ADR-085): no test that only reads `.md` files, importing no
 *     code and starting no process.
 *   - retries: `retries` / `retry` in each `playwright.config.*` and
 *     `vitest*.config.*` is literally `0` (or absent).
 *   - grandfather-colocation (AGENTS.md § Testing & Validation): no test file
 *     under `packages/agent-core/src/` or `tools/cli/src/` sits outside a
 *     `__tests__/` directory — those two packages are documented as fully
 *     `__tests__/`-based, never mixed with colocated tests.
 *
 * Existing hits live in `scripts/test-hygiene-allowlist.json` as
 * rule -> file -> count. A count above the recorded one fails; a recorded count
 * above the real one also fails (stale), so the list only shrinks.
 *
 * Usage: node scripts/check-test-hygiene.mjs [--root <dir>] [--write-allowlist]
 * Exit code: 0 when every rule passes or is allowlisted, 1 otherwise
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST_PATH = "scripts/test-hygiene-allowlist.json";
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "coverage"]);
const TEST_FILE = /\.test\.(?:ts|tsx|mjs)$/;
const CONFIG_FILE = /^(?:playwright|vitest)(?:\.[\w-]+)?\.config\.(?:ts|mts|mjs|js|cjs)$/;
const MODIFIER = /\.(only|skip|todo)\(/g;
const ISSUE_REF = /#\d+/;
const RETRIES = /\bretr(?:y|ies)\s*:\s*([^,\n}]+)/g;
const GRANDFATHERED_PACKAGE_DIRS = ["packages/agent-core/src/", "tools/cli/src/"];

/** True for a test file under a grandfathered package that sits outside `__tests__/`. */
function isUngrandfatheredColocation(file) {
  return (
    GRANDFATHERED_PACKAGE_DIRS.some((dir) => file.startsWith(dir)) && !file.includes("__tests__/")
  );
}

/** True when `prefix` ends inside an open string literal (odd quote count). */
function insideString(prefix) {
  return ['"', "'", "`"].some((quote) => prefix.split(quote).length % 2 === 0);
}

const READS_FILE = /\breadFile(?:Sync)?\(/;
const MARKDOWN_LITERAL = /["'`][^"'`\n]*\.md["'`]/;
const IMPORT_SPECIFIER = /\bfrom\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gm;
const RUNS_CODE = /\bimport\(|\brequire\(|\bcreateRequire\b|\bfetch\(/;
const CODE_OR_CONFIG_LITERAL = /["'`][^"'`\n]*\.(?:ya?ml|json|tsx?|mjs|cjs|jsx?|sh|css|toml)["'`]/;
const CODE_PACKAGE = /^(?:@\/|@mbe\/|@mattbutlerengineering\/|(?:node:)?child_process$)/;

/** A sibling inside `__tests__` is a helper; any other relative import is code under test. */
function isCodeImport(file, specifier) {
  if (CODE_PACKAGE.test(specifier)) return true;
  if (specifier.startsWith("../")) return true;
  return specifier.startsWith("./") && !file.includes("__tests__/");
}

function isProseOnly(file, text) {
  if (!READS_FILE.test(text) || !MARKDOWN_LITERAL.test(text)) return false;
  // Import specifiers name helpers, not files the test reads.
  const body = text.replace(IMPORT_SPECIFIER, "");
  if (RUNS_CODE.test(text) || CODE_OR_CONFIG_LITERAL.test(body)) return false;
  return ![...text.matchAll(IMPORT_SPECIFIER)].some((m) => isCodeImport(file, m[1] ?? m[2]));
}

/** Pure scan of one test file's text — returns findings, never logs or exits. */
export function scanTestFile(file, text) {
  const lines = text.split("\n");
  const findings = [];
  lines.forEach((line, index) => {
    for (const match of line.matchAll(MODIFIER)) {
      if (insideString(line.slice(0, match.index))) continue;
      const [, modifier] = match;
      const lineNumber = index + 1;
      if (modifier === "only") {
        findings.push({ rule: "only", file, message: `line ${lineNumber}: committed \`.only(\`` });
      } else if (!ISSUE_REF.test(line) && !ISSUE_REF.test(lines[index - 1] ?? "")) {
        findings.push({
          rule: "skip-without-issue",
          file,
          message: `line ${lineNumber}: \`.${modifier}(\` has no #<issue> on this or the previous line`,
        });
      }
    }
  });
  if (isProseOnly(file, text)) {
    findings.push({
      rule: "prose-only",
      file,
      message: "only reads markdown and runs no code (.claude/rules/test-decisions.md)",
    });
  }
  if (isUngrandfatheredColocation(file)) {
    findings.push({
      rule: "grandfather-colocation",
      file,
      message:
        "colocated test in a fully __tests__/-based package (AGENTS.md § Testing & Validation) — move it under __tests__/",
    });
  }
  return findings;
}

/** Pure scan of one playwright/vitest config's text. */
export function scanConfig(file, text) {
  return [...text.matchAll(RETRIES)]
    .filter(([, value]) => value.trim() !== "0")
    .map(([, value]) => ({
      rule: "retries",
      file,
      message: `retries is \`${value.trim()}\`, expected 0`,
    }));
}

/**
 * Compares findings with the count allowlist (rule -> file -> count).
 * Over the recorded count (or unrecorded) is a violation; under it is stale.
 */
export function applyAllowlist(findings, allowlist) {
  const groups = new Map();
  for (const finding of findings) {
    const key = `${finding.rule}\u0000${finding.file}`;
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }
  const newViolations = [];
  const staleEntries = [];
  for (const [key, group] of groups) {
    const [rule, file] = key.split("\u0000");
    const recorded = allowlist[rule]?.[file] ?? 0;
    if (group.length > recorded) newViolations.push(...group.slice(recorded));
    else if (group.length < recorded) {
      staleEntries.push({ rule, file, recorded, actual: group.length });
    }
  }
  for (const [rule, files] of Object.entries(allowlist)) {
    for (const [file, recorded] of Object.entries(files)) {
      if (!groups.has(`${rule}\u0000${file}`)) {
        staleEntries.push({ rule, file, recorded, actual: 0 });
      }
    }
  }
  return { newViolations, staleEntries };
}

/** Every prose-only entry says why it stays; other rules need no reason. */
export function findMissingReasons(allowlist, reasons) {
  return Object.keys(allowlist["prose-only"] ?? {})
    .filter((file) => !reasons["prose-only"]?.[file]?.trim())
    .map((file) => ({ rule: "prose-only", file }));
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || SKIPPED_DIRS.has(entry.name)) continue;
      yield* walk(join(dir, entry.name));
    } else {
      yield join(dir, entry.name);
    }
  }
}

/** Raw findings across the tree under `root`, before the allowlist. */
function findRawHits(root = DEFAULT_ROOT) {
  const findings = [];
  for (const path of walk(root)) {
    const name = basename(path);
    const scan = TEST_FILE.test(name) ? scanTestFile : CONFIG_FILE.test(name) ? scanConfig : null;
    if (scan) findings.push(...scan(relative(root, path), readFileSync(path, "utf-8")));
  }
  return findings;
}

function loadAllowlist(root = DEFAULT_ROOT) {
  const path = join(root, ALLOWLIST_PATH);
  if (!existsSync(path)) return { rules: {}, reasons: {} };
  const { _comment, _reasons = {}, ...rules } = JSON.parse(readFileSync(path, "utf-8"));
  return { rules, reasons: _reasons };
}

function buildAllowlist(findings, reasons) {
  const rules = {};
  for (const { rule, file } of findings) {
    const byFile = (rules[rule] ??= {});
    byFile[file] = (byFile[file] ?? 0) + 1;
  }
  const sorted = Object.fromEntries(
    Object.keys(rules)
      .sort()
      .map((rule) => [
        rule,
        Object.fromEntries(
          Object.keys(rules[rule])
            .sort()
            .map((file) => [file, rules[rule][file]])
        ),
      ])
  );
  return {
    _comment:
      "Ratchet allowlist for scripts/check-test-hygiene.mjs (ADR-061). rule -> file -> count. Entries only shrink: fix the hit, lower or delete the entry.",
    ...sorted,
    _reasons: {
      "prose-only": Object.fromEntries(
        Object.keys(sorted["prose-only"] ?? {})
          .filter((file) => reasons["prose-only"]?.[file])
          .map((file) => [file, reasons["prose-only"][file]])
      ),
    },
  };
}

function rootFromArgs(argv) {
  const index = argv.indexOf("--root");
  return index === -1 ? DEFAULT_ROOT : argv[index + 1];
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-test-hygiene.mjs");

if (isMain) {
  const root = rootFromArgs(process.argv);
  const raw = findRawHits(root);

  if (process.argv.includes("--write-allowlist")) {
    writeFileSync(
      join(root, ALLOWLIST_PATH),
      `${JSON.stringify(buildAllowlist(raw, loadAllowlist(root).reasons), null, 2)}\n`
    );
    process.stdout.write(`Wrote ${ALLOWLIST_PATH} with ${raw.length} hits.\n`);
    process.exit(0);
  }

  const { rules, reasons } = loadAllowlist(root);
  const { newViolations, staleEntries } = applyAllowlist(raw, rules);
  const findings = [
    ...newViolations.map((v) => ({ ...v, kind: "violation" })),
    ...staleEntries.map((s) => ({ ...s, kind: "stale" })),
    ...findMissingReasons(rules, reasons).map((m) => ({ ...m, kind: "reason" })),
  ];

  process.exit(
    runCheck({
      name: "Test hygiene",
      findings,
      formatFinding: (f) =>
        f.kind === "reason"
          ? `${f.file}: [${f.rule}] allowlist entry has no reason — add one under _reasons`
          : f.kind === "violation"
            ? `${f.file}: [${f.rule}] ${f.message}`
            : `${f.file}: [${f.rule}] allowlist records ${f.recorded} but only ${f.actual} found — lower the count`,
      passMessage: "PASS: Every test file and config passes hygiene rules or is allowlisted.",
      failMessage:
        "FAIL: Test hygiene check found issues.\n" +
        "Fix the test (remove .only, add an #<issue> to the skip), or if it is pre-existing\n" +
        `debt, record it in ${ALLOWLIST_PATH} (per rule and file) and file a burn-down issue.\n` +
        "A stale count means a hit was fixed: lower or delete the entry.",
    })
  );
}
