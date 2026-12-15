#!/usr/bin/env node

/**
 * Lock-safety guard (ADR-069): scans NEW Prisma migration SQL for statements
 * that take a long lock on an existing table, beyond the data loss that
 * `check-destructive-migrations.js` already covers:
 *
 *   create-index          CREATE INDEX without CONCURRENTLY
 *   add-column-not-null   ADD COLUMN ... NOT NULL without DEFAULT
 *   alter-column-type     ALTER COLUMN ... TYPE
 *   add-constraint        ADD CONSTRAINT without NOT VALID (or USING INDEX)
 *   rename                RENAME of a table, column or index
 *
 * Intentional use is marked `-- UNSAFE-OK: <reason>` on the statement's line
 * range or the line directly above it; a marker with no reason is itself a
 * finding. Tables created in the same file are exempt: nothing can be
 * waiting on a lock for a table that does not exist yet.
 *
 * Only new files are scanned (diff against the merge-base of the base ref),
 * so the ratchet needs no allowlist. Base resolution and the fail-closed
 * BLOCKED exit match check-destructive-migrations.js. This is mechanical and
 * complementary to the migration-reviewer agent, which still judges intent.
 *
 * Usage: node scripts/check-migration-safety.mjs [base-ref]
 *        node scripts/check-migration-safety.mjs --dir <dir>   (scan every .sql in <dir>)
 * Exit code: 0 safe, 1 hazards found, 10 diff base unresolvable (BLOCKED).
 */

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runCheck } from "./lib/fitness-check.mjs";

export const BLOCKED_EXIT_CODES = { "base-unresolvable": 10 };

const MIGRATION_PATHSPEC = "services/*/prisma/migrations/**/*.sql";
const UNSAFE_OK = /--\s*UNSAFE-OK:(.*)$/i;

const TABLE = String.raw`(?:"[^"]+"|[\w.]+)`;
const unquote = (name) => name.replace(/"/g, "");

/** @type {{ hazard: string, test: (sql: string) => string | null }[]} */
const RULES = [
  {
    hazard: "create-index",
    test: (sql) =>
      /^CREATE\s+(?:UNIQUE\s+)?INDEX\b(?!\s+CONCURRENTLY\b)/i.test(sql)
        ? (sql.match(new RegExp(String.raw`\bON\s+(?:ONLY\s+)?(${TABLE})`, "i"))?.[1] ?? "")
        : null,
  },
  {
    hazard: "add-column-not-null",
    test: (sql) => {
      const table = sql.match(new RegExp(String.raw`^ALTER\s+TABLE\s+(?:ONLY\s+)?(${TABLE})`, "i"));
      if (!table) return null;
      const bad = sql
        .split(/\bADD\s+COLUMN\b/i)
        .slice(1)
        .some((col) => /\bNOT\s+NULL\b/i.test(col) && !/\bDEFAULT\b/i.test(col));
      return bad ? table[1] : null;
    },
  },
  {
    hazard: "alter-column-type",
    test: (sql) => alterTable(sql, /\bALTER\s+COLUMN\s+\S+\s+(?:SET\s+DATA\s+)?TYPE\b/i),
  },
  {
    hazard: "add-constraint",
    test: (sql) =>
      /\bADD\s+CONSTRAINT\b/i.test(sql) && !/\bNOT\s+VALID\b|\bUSING\s+INDEX\b/i.test(sql)
        ? alterTable(sql, /./)
        : null,
  },
  {
    hazard: "rename",
    test: (sql) =>
      alterTable(sql, /\bRENAME\b/i) ?? (/^ALTER\s+INDEX\b.*\bRENAME\b/i.test(sql) ? "" : null),
  },
];

/** Table name when `sql` is an ALTER TABLE matching `pattern`, else null. */
function alterTable(sql, pattern) {
  const table = sql.match(new RegExp(String.raw`^ALTER\s+TABLE\s+(?:ONLY\s+)?(${TABLE})`, "i"));
  return table && pattern.test(sql) ? table[1] : null;
}

/**
 * Split SQL into statements with the line each starts on and the line range
 * it spans. Comments are kept out of `text` but returned separately.
 */
function splitStatements(content) {
  const statements = [];
  let text = "";
  let start = null;
  const lines = content.split("\n");
  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    const code = raw.replace(/--.*$/, "");
    let rest = code;
    while (rest.length > 0) {
      const semi = rest.indexOf(";");
      const chunk = semi === -1 ? rest : rest.slice(0, semi);
      if (chunk.trim() !== "" && start === null) start = lineNo;
      text += `${chunk} `;
      if (semi === -1) break;
      statements.push({ sql: text.trim(), start: start ?? lineNo, end: lineNo });
      text = "";
      start = null;
      rest = rest.slice(semi + 1);
    }
  });
  if (text.trim() !== "")
    statements.push({ sql: text.trim(), start: start ?? 1, end: lines.length });
  return statements;
}

/**
 * Pure scan of one migration's SQL.
 *
 * @param {string} content
 * @returns {{ line: number, hazard: string }[]} sorted by line
 */
export function scanMigrationSql(content) {
  const lines = content.split("\n");
  const markers = new Map();
  lines.forEach((raw, index) => {
    const match = raw.match(UNSAFE_OK);
    if (match) markers.set(index + 1, match[1].trim() !== "");
  });

  const findings = [...markers]
    .filter(([, hasReason]) => !hasReason)
    .map(([line]) => ({ line, hazard: "unsafe-ok-without-reason" }));

  const statements = splitStatements(content);
  const created = new Set(
    statements.flatMap(({ sql }) => {
      const name = sql.match(
        new RegExp(String.raw`^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(${TABLE})`, "i")
      );
      return name ? [unquote(name[1])] : [];
    })
  );

  for (const { sql, start, end } of statements) {
    for (const { hazard, test } of RULES) {
      const table = test(sql);
      if (table === null || created.has(unquote(table))) continue;
      let approved = false;
      for (let line = start - 1; line <= end; line += 1) approved ||= markers.get(line) === true;
      if (!approved) findings.push({ line: start, hazard });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

/** Scan files, returning `{ file, line, hazard }` findings. */
function findMigrationHazards(files) {
  return files.flatMap((file) =>
    scanMigrationSql(readFileSync(file, "utf-8")).map((finding) => ({ file, ...finding }))
  );
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-migration-safety.mjs");

if (isMain) {
  const report = (files) => {
    process.stdout.write(`Checking ${files.length} new migration file(s) for lock hazards...\n\n`);
    const findings = findMigrationHazards(files);
    const exitCode = runCheck({
      name: "migration safety",
      findings,
      formatFinding: ({ file, line, hazard }) => `${file}:${line} ${hazard}`,
      passMessage: "PASS: No unmarked migration lock hazards found.",
      failMessage:
        `FAIL: Found ${findings.length} lock hazard(s). Mark intentional use with` +
        " `-- UNSAFE-OK: <reason>` (ADR-069):\n",
    });
    process.exit(exitCode);
  };

  if (process.argv[2] === "--dir") {
    const dir = process.argv[3];
    report(
      readdirSync(dir)
        .filter((name) => name.endsWith(".sql"))
        .sort()
        .map((name) => join(dir, name))
    );
  }

  const baseRef = process.argv[2] || "origin/main";
  let base;
  try {
    // `--end-of-options`: a ref beginning with "-" is a ref, never a merge-base flag (#10143).
    base = execFileSync("git", ["merge-base", "--end-of-options", "HEAD", baseRef], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    runCheck({
      name: "migration safety",
      findings: [`merge-base(HEAD, ${baseRef}) did not resolve`],
      formatFinding: (line) => line,
      failMessage:
        "BLOCKED: migration-safety check could not resolve a diff base.\n" +
        "It needs `origin/main` and enough history for a merge base: in CI\n" +
        "that means `fetch-depth: 0`; locally, `git fetch origin main`.\n" +
        "Failing closed: a silently skipped gate reads exactly like a green one.",
    });
    process.exit(BLOCKED_EXIT_CODES["base-unresolvable"]);
  }

  const files = execFileSync(
    "git",
    ["diff", "--name-only", "--diff-filter=A", base, "HEAD", "--", MIGRATION_PATHSPEC],
    { encoding: "utf-8" }
  )
    .trim()
    .split("\n")
    .filter(Boolean);

  if (files.length === 0) {
    process.exit(
      runCheck({
        name: "migration safety",
        findings: [],
        passMessage: `PASS: No new migration files since ${baseRef}; nothing to check.`,
      })
    );
  }
  report(files);
}
