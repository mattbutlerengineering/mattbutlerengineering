#!/usr/bin/env node

/**
 * Architecture fitness test: per-file ratchet on TypeScript escape hatches in
 * production code (`services/*`, `packages/*`, `apps/*` under `src/`, tests
 * and `.d.ts` excluded). Decision and rationale: ADR-067, section "Escape
 * hatches" (docs/adr/ADR-067-type-aware-promise-lint-rules-are-errors-with-suppressed-debt.md;
 * the issue named it ADR-060, the type-aware lint ADR on main is 067).
 *
 * Kinds counted per file: `ts-ignore`, `ts-expect-error-undescribed` (a
 * `@ts-expect-error` with no text after it), `as-any`, `any-annotation`
 * (`: any`). Existing debt is recorded in `scripts/ts-escape-hatches-allowlist.json`
 * as `{ files: { <path>: { <kind>: <count> } } }`. A file that gains a kind
 * beyond its recorded count (or any, when unlisted) fails; a file whose
 * count fell below its record also fails until `--update` shrinks the entry.
 * Complements, never replaces, the global `anyType` count in
 * `metrics/ai-antipattern-baselines.json`.
 *
 * Usage: node scripts/check-ts-escape-hatches.mjs [--root <dir>] [--update]
 * `--update` rewrites the allowlist and prints the delta; it refuses to grow
 * an allowlist that already exists. Exit code: 0 when clean, 1 otherwise.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST_PATH = "scripts/ts-escape-hatches-allowlist.json";
const WORKSPACE_DIRS = ["services", "packages", "apps"];
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts)$/;
const NON_PRODUCTION = /(?:\.d\.ts$|\.(?:test|spec)\.[cm]?tsx?$|(?:^|\/)__tests__\/)/;
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", ".turbo", ".next"]);

const TS_IGNORE = /(?:\/\/|\/\*)\s*@ts-ignore\b/;
const TS_EXPECT_ERROR = /(?:\/\/|\/\*)\s*@ts-expect-error\b(.*)$/;
const AS_ANY = /\bas\s+any\b/;
const ANY_ANNOTATION = /:\s*any\b/;
// Single/double-quoted strings can't legally contain a literal newline, so
// exclude `\n` from their body: an unterminated or mismatched quote
// elsewhere in the file (an apostrophe in prose, say) must not swallow
// unrelated lines of real code into one "string" match. Template literals
// may legitimately span lines, so backtick strings keep that span.
const STRING_LITERAL = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
const BLOCK_COMMENT = /\/\*[^]*?\*\//g;
// A continuation line of a multi-line block comment opened on an earlier
// line (e.g. JSDoc's leading ` * `) — never a line whose own `/* ... */`
// opens and closes on this line, nor one closing with `*/`.
const COMMENT_CONTINUATION_LINE = /^\s*\*(?!\/)/;

/** Blanks out a regex's matches in `text`, preserving length (and newlines). */
function blank(text, pattern) {
  return text.replace(pattern, (match) => match.replace(/[^\n]/g, " "));
}

/** Pure scan of one file's text — returns `{ line, kind }` per escape hatch. */
export function findEscapeHatches(text) {
  // Strip string/template-literal contents first, so a `//` or `as any` /
  // `: any` text inside a string never feeds the comment or escape-hatch
  // regexes below. Length and line breaks are preserved for line:col
  // reporting.
  const strippedLines = blank(text, STRING_LITERAL).split("\n");

  return text.split("\n").flatMap((raw, index) => {
    const line = index + 1;
    const found = [];
    if (TS_IGNORE.test(raw)) found.push({ line, kind: "ts-ignore" });
    const expectError = TS_EXPECT_ERROR.exec(raw);
    if (expectError && expectError[1].replace(/\*\/\s*$/, "").trim() === "") {
      found.push({ line, kind: "ts-expect-error-undescribed" });
    }
    if (COMMENT_CONTINUATION_LINE.test(raw)) return found;
    // Strip any `/* ... */` span(s) that open and close on this line, then
    // the remaining `//` line comment — never early-return on a leading
    // `/*`, so code after it still gets scanned.
    const code = blank(strippedLines[index], BLOCK_COMMENT).replace(/\/\/.*$/, "");
    if (AS_ANY.test(code)) found.push({ line, kind: "as-any" });
    if (ANY_ANNOTATION.test(code)) found.push({ line, kind: "any-annotation" });
    return found;
  });
}

/** Production source files (repo-relative, forward slashes) under `src/` of each workspace. */
function listSourceFiles(root) {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      if (SKIPPED_DIRS.has(entry.name)) return [];
      const path = join(dir, entry.name);
      return entry.isDirectory() ? walk(path) : [path];
    });
  return WORKSPACE_DIRS.flatMap((group) => {
    const groupDir = join(root, group);
    if (!existsSync(groupDir)) return [];
    return readdirSync(groupDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(groupDir, entry.name, "src")))
      .flatMap((entry) => walk(join(groupDir, entry.name, "src")));
  })
    .map((path) => relative(root, path).split("\\").join("/"))
    .filter((path) => SOURCE_FILE.test(path) && !NON_PRODUCTION.test(path))
    .sort();
}

/** Scans the tree: `{ scanned, hits }` where hits is path -> [{ line, kind }]. */
function scanTree(root = DEFAULT_ROOT) {
  const files = listSourceFiles(root);
  const hits = {};
  for (const file of files) {
    const found = findEscapeHatches(readFileSync(join(root, file), "utf-8"));
    if (found.length > 0) hits[file] = found;
  }
  return { scanned: files.length, hits };
}

/** hits -> path -> kind -> count. */
function countHits(hits) {
  return Object.fromEntries(
    Object.entries(hits).map(([file, found]) => {
      const counts = {};
      for (const { kind } of found) counts[kind] = (counts[kind] ?? 0) + 1;
      return [file, counts];
    })
  );
}

/** Pure ratchet comparison of current counts against the recorded ones. */
export function compareToAllowlist(current, allowed) {
  const violations = [];
  const shrinkable = [];
  for (const file of new Set([...Object.keys(current), ...Object.keys(allowed)])) {
    const kinds = new Set([
      ...Object.keys(current[file] ?? {}),
      ...Object.keys(allowed[file] ?? {}),
    ]);
    for (const kind of kinds) {
      const now = current[file]?.[kind] ?? 0;
      const recorded = allowed[file]?.[kind] ?? 0;
      if (now > recorded) violations.push({ file, kind, now, recorded });
      if (now < recorded) shrinkable.push({ file, kind, now, recorded });
    }
  }
  return { violations, shrinkable };
}

function loadAllowlist(root) {
  const path = join(root, ALLOWLIST_PATH);
  if (!existsSync(path)) return { exists: false, files: {} };
  return { exists: true, files: JSON.parse(readFileSync(path, "utf-8")).files ?? {} };
}

function buildAllowlist(current) {
  const files = Object.fromEntries(
    Object.keys(current)
      .sort()
      .map((file) => [file, Object.fromEntries(Object.entries(current[file]).sort())])
  );
  return {
    _comment:
      "Per-file ratchet for scripts/check-ts-escape-hatches.mjs (ADR-067). Counts only shrink: fix the escape hatch, then run `node scripts/check-ts-escape-hatches.mjs --update`.",
    files,
  };
}

function rootFromArgs(argv) {
  const index = argv.indexOf("--root");
  return index === -1 ? DEFAULT_ROOT : argv[index + 1];
}

const say = (line) => process.stdout.write(`${line}\n`);

function runUpdate(root, current, allowlist) {
  const { violations, shrinkable } = compareToAllowlist(current, allowlist.files);
  if (allowlist.exists && violations.length > 0) {
    say("FAIL: --update refuses to grow the allowlist. Fix these instead:");
    for (const v of violations) say(`  ${v.file}: ${v.kind} ${v.recorded} -> ${v.now}`);
    return 1;
  }
  mkdirSync(dirname(join(root, ALLOWLIST_PATH)), { recursive: true });
  writeFileSync(
    join(root, ALLOWLIST_PATH),
    `${JSON.stringify(buildAllowlist(current), null, 2)}\n`
  );
  const delta = allowlist.exists ? shrinkable : violations;
  for (const d of delta) say(`  ${d.file}: ${d.kind} ${d.recorded} -> ${d.now}`);
  say(`Wrote ${ALLOWLIST_PATH} (${delta.length} entries changed).`);
  return 0;
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-ts-escape-hatches.mjs");

if (isMain) {
  const root = rootFromArgs(process.argv);
  const { scanned, hits } = scanTree(root);
  const current = countHits(hits);
  const allowlist = loadAllowlist(root);

  if (scanned === 0) {
    process.exit(
      runCheck({
        name: "TS escape hatches",
        findings: [{ message: "scanned 0 files — a scan that matches nothing is not a pass" }],
        formatFinding: (f) => f.message,
      })
    );
  }

  if (process.argv.includes("--update")) {
    process.exit(runUpdate(root, current, allowlist));
  }

  const { violations, shrinkable } = compareToAllowlist(current, allowlist.files);
  const findings = [
    ...violations.flatMap(({ file, kind, recorded }) =>
      hits[file]
        .filter((h) => h.kind === kind)
        .map((h) => ({ text: `${file}:${h.line} [${kind}] (allowed ${recorded} in this file)` }))
    ),
    ...shrinkable.map(({ file, kind, now, recorded }) => ({
      text: `${file} [${kind}] fell from ${recorded} to ${now}: run \`node scripts/check-ts-escape-hatches.mjs --update\` to ratchet down`,
    })),
  ];

  process.exit(
    runCheck({
      name: "TS escape hatches",
      findings,
      formatFinding: (f) => f.text,
      passMessage: `PASS: scanned ${scanned} files; no escape hatch beyond the per-file allowlist.`,
      failMessage:
        "FAIL: TS escape hatch ratchet violated. Remove the new `@ts-ignore`/`as any`/`: any`\n" +
        "(use a described `@ts-expect-error` or a real type); counts that fell must be recorded:",
    })
  );
}
