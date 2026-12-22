#!/usr/bin/env node
/**
 * Fail-closed Prisma 7 `migrate diff --from-migrations` checker (#13103).
 *
 * Runs `pnpm exec prisma migrate diff --from-migrations prisma/migrations
 * --to-schema prisma/schema.prisma --exit-code` inside `services/<service>`.
 *
 * - Exit 0: passes unless the allowlist still carries stale entries.
 * - Exit 1 (or any status other than 0/2): fails closed immediately.
 * - Exit 2: parses every table block and top-level diff item, automatically
 *   recognizes active PostgreSQL partial unique indexes from migration SQL
 *   (skipping any later dropped by `DROP INDEX`), matches remaining items
 *   against `scripts/prisma-migrate-diff-allowlist.json`, and fails closed if
 *   any unexpected item or stale allowlist entry exists.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripComments } from "./lib/strip-comments.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DEFAULT_ALLOWLIST_PATH = join(__dirname, "prisma-migrate-diff-allowlist.json");

const SAFE_SERVICE_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** Strip SQL `-- ...` line comments and block comments using the shared quote-aware helper. */
function stripSqlComments(sql) {
  return stripComments(sql).replace(/--[^\n]*/g, " ");
}

/** Normalize a comma-separated index column list (strip quotes and collapse whitespace). */
function normalizeColumns(rawCols) {
  return rawCols
    .split(",")
    .map((part) => part.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean)
    .join(", ");
}

/** Return the `(table, normalizedCols)` key used to match diff lines against partial indexes. */
function partialIndexKey(table, rawCols) {
  return `${table}::${normalizeColumns(rawCols)}`;
}

/**
 * Compute the set of active partial unique index keys (`"table::col1, col2"`)
 * by replaying migration SQL statements chronologically.
 *
 * @param {Array<{ name: string, sql: string }>} migrations Chronologically ordered migrations.
 * @returns {Set<string>} Active partial unique index keys.
 */
export function findActivePartialUniqueIndexesFromSql(migrations) {
  const activeByName = new Map();

  for (const { sql } of migrations) {
    const statements = stripSqlComments(sql).split(";");
    for (const raw of statements) {
      const stmt = raw.trim().replace(/\s+/g, " ");
      if (!stmt) continue;

      const dropMatch = stmt.match(
        /^DROP INDEX(?:\s+CONCURRENTLY)?(?:\s+IF EXISTS)?\s+(?:"?[a-zA-Z0-9_]+"?\.)?"?([a-zA-Z0-9_]+)"?(?:\s+(?:CASCADE|RESTRICT))?$/i
      );
      if (dropMatch) {
        activeByName.delete(dropMatch[1]);
        continue;
      }

      const createUniqueMatch = stmt.match(
        /^CREATE UNIQUE INDEX(?:\s+CONCURRENTLY)?(?:\s+IF NOT EXISTS)?\s+"?([a-zA-Z0-9_]+)"?\s+ON\s+(?:"?[a-zA-Z0-9_]+"?\.)?"?([a-zA-Z0-9_]+)"?(?:\s+USING\s+[a-zA-Z0-9_]+)?\s*\(([^()]+)\)(.*)$/i
      );
      if (!createUniqueMatch) continue;

      const [, indexName, table, rawCols, trailing] = createUniqueMatch;
      if (/\bWHERE\b/i.test(trailing)) {
        activeByName.set(indexName, partialIndexKey(table, rawCols));
      } else {
        // A non-partial unique index reusing the name is no longer partial.
        activeByName.delete(indexName);
      }
    }
  }

  return new Set(activeByName.values());
}

/** Load and chronologically scan all `migration.sql` files in a migrations directory. */
export function findActivePartialUniqueIndexes(migrationsDir) {
  if (!existsSync(migrationsDir)) return new Set();

  const entries = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

  const migrations = [];
  for (const name of entries) {
    const sqlPath = join(migrationsDir, name, "migration.sql");
    if (!existsSync(sqlPath)) continue;
    migrations.push({ name, sql: readFileSync(sqlPath, "utf8") });
  }

  return findActivePartialUniqueIndexesFromSql(migrations);
}

/**
 * Parse Prisma `migrate diff` human-readable output into `{ table, line }` items.
 *
 * Recognizes `[*] Changed the \`<table>\` table` blocks and their indented
 * `[+]` / `[-]` / `[*]` entries, plus any top-level `[+]` / `[-]` / `[*]`
 * entries outside a table block (`table: null`).
 */
export function parseMigrateDiff(stdout) {
  const items = [];
  let currentTable = null;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, "");
    if (!line) continue;

    const tableHeader = line.match(/^\[[+\-*]\]\s+Changed the `([^`]+)` table$/);
    if (tableHeader) {
      currentTable = tableHeader[1];
      continue;
    }

    const indentedItem = line.match(/^\s+\[([+\-*])\]\s+(.+)$/);
    if (indentedItem && currentTable !== null) {
      items.push({ table: currentTable, line: `[${indentedItem[1]}] ${indentedItem[2]}` });
      continue;
    }

    const topLevelItem = line.match(/^\[([+\-*])\]\s+(.+)$/);
    if (topLevelItem) {
      currentTable = null;
      items.push({ table: null, line: `[${topLevelItem[1]}] ${topLevelItem[2]}` });
      continue;
    }

    if (!/^\s/.test(line)) {
      currentTable = null;
    }
  }

  return items;
}

/** Format a diff item for human-readable diagnostics and allowlist keys. */
export function formatDiffItem(item) {
  return item.table === null ? item.line : `${item.table}: ${item.line}`;
}

/** Load allowlist JSON, returning the entry array for `service` (empty if none). */
export function loadAllowlist(allowlistPath = DEFAULT_ALLOWLIST_PATH) {
  const raw = JSON.parse(readFileSync(allowlistPath, "utf8"));
  const result = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key.startsWith("_")) continue;
    if (!Array.isArray(value)) {
      throw new Error(`Allowlist entry for "${key}" must be an array`);
    }
    result[key] = value;
  }
  return result;
}

/**
 * Evaluate a Prisma `migrate diff --exit-code` result against active partial
 * unique indexes and the per-service allowlist.
 *
 * @returns {{
 *   ok: boolean,
 *   reason?: string,
 *   recognizedPartialIndexes: Array<{ table: string|null, line: string }>,
 *   allowlisted: Array<{ table: string|null, line: string }>,
 *   unexpected: Array<{ table: string|null, line: string }>,
 *   staleAllowlist: Array<{ table: string|null, line: string, reason?: string }>,
 * }}
 */
export function evaluateMigrateDiff({
  status,
  stdout = "",
  stderr = "",
  error = undefined,
  allowlist = [],
  activePartialIndexes = new Set(),
}) {
  if (error) {
    return {
      ok: false,
      reason: `Failed to execute prisma migrate diff: ${error.message ?? String(error)}`,
      recognizedPartialIndexes: [],
      allowlisted: [],
      unexpected: [],
      staleAllowlist: [],
    };
  }

  if (status !== 0 && status !== 2) {
    const detail = [stderr.trim(), stdout.trim()].filter(Boolean).join("\n");
    return {
      ok: false,
      reason: `prisma migrate diff exited with unexpected status ${status}${detail ? `:\n${detail}` : ""}`,
      recognizedPartialIndexes: [],
      allowlisted: [],
      unexpected: [],
      staleAllowlist: [],
    };
  }

  if (status === 0) {
    const staleAllowlist = allowlist.slice();
    return {
      ok: staleAllowlist.length === 0,
      reason:
        staleAllowlist.length > 0
          ? `prisma migrate diff reported no difference, but ${staleAllowlist.length} allowlist entry/entries are stale`
          : undefined,
      recognizedPartialIndexes: [],
      allowlisted: [],
      unexpected: [],
      staleAllowlist,
    };
  }

  const parsed = parseMigrateDiff(stdout);
  if (parsed.length === 0) {
    return {
      ok: false,
      reason:
        "prisma migrate diff exited 2 (drift detected), but no diff items could be parsed from stdout",
      recognizedPartialIndexes: [],
      allowlisted: [],
      unexpected: [],
      staleAllowlist: [],
    };
  }

  const recognizedPartialIndexes = [];
  const allowlisted = [];
  const unexpected = [];
  const allowlistKey = (entry) => `${entry.table ?? "<top>"}::${entry.line}`;
  const remainingAllowlist = new Map();
  for (const entry of allowlist) {
    const key = allowlistKey(entry);
    const list = remainingAllowlist.get(key) ?? [];
    list.push(entry);
    remainingAllowlist.set(key, list);
  }

  for (const item of parsed) {
    if (item.table !== null) {
      const removedUniqueMatch = item.line.match(
        /^\[-\] Removed unique index on columns \(([^)]+)\)$/
      );
      if (
        removedUniqueMatch &&
        activePartialIndexes.has(partialIndexKey(item.table, removedUniqueMatch[1]))
      ) {
        recognizedPartialIndexes.push(item);
        continue;
      }
    }

    const key = allowlistKey(item);
    const bucket = remainingAllowlist.get(key);
    if (bucket && bucket.length > 0) {
      bucket.shift();
      allowlisted.push(item);
      continue;
    }

    unexpected.push(item);
  }

  const staleAllowlist = [...remainingAllowlist.values()].flat();
  const ok = unexpected.length === 0 && staleAllowlist.length === 0;
  let reason;
  if (!ok) {
    const parts = [];
    if (unexpected.length > 0) parts.push(`${unexpected.length} unexpected drift item(s)`);
    if (staleAllowlist.length > 0)
      parts.push(`${staleAllowlist.length} stale allowlist entry/entries`);
    reason = parts.join(" and ");
  }

  return {
    ok,
    reason,
    recognizedPartialIndexes,
    allowlisted,
    unexpected,
    staleAllowlist,
  };
}

function parseServiceArg(argv) {
  const idx = argv.indexOf("--service");
  if (idx === -1 || idx + 1 >= argv.length) {
    throw new Error("Usage: node scripts/check-prisma-migrate-diff.mjs --service <name>");
  }
  const service = argv[idx + 1];
  if (!SAFE_SERVICE_NAME.test(service)) {
    throw new Error(`Invalid service name: "${service}"`);
  }
  return service;
}

function main() {
  const service = parseServiceArg(process.argv.slice(2));
  const serviceDir = resolve(ROOT, "services", service);
  const schemaPath = join(serviceDir, "prisma", "schema.prisma");
  const migrationsDir = join(serviceDir, "prisma", "migrations");

  if (!existsSync(schemaPath)) {
    console.error(`ERROR: Schema not found at ${schemaPath}`);
    process.exit(1);
  }

  const allAllowlists = loadAllowlist();
  const serviceAllowlist = allAllowlists[service] ?? [];
  const activePartialIndexes = findActivePartialUniqueIndexes(migrationsDir);

  const proc = spawnSync(
    "pnpm",
    [
      "exec",
      "prisma",
      "migrate",
      "diff",
      "--from-migrations",
      "prisma/migrations",
      "--to-schema",
      "prisma/schema.prisma",
      "--exit-code",
    ],
    {
      cwd: serviceDir,
      encoding: "utf8",
    }
  );

  const result = evaluateMigrateDiff({
    status: proc.status,
    stdout: proc.stdout ?? "",
    stderr: proc.stderr ?? "",
    error: proc.error,
    allowlist: serviceAllowlist,
    activePartialIndexes,
  });

  if (result.recognizedPartialIndexes.length > 0) {
    process.stdout.write(
      `Recognized ${result.recognizedPartialIndexes.length} active partial unique index(es) for ${service}:\n`
    );
    for (const item of result.recognizedPartialIndexes) {
      process.stdout.write(`  [partial-unique] ${formatDiffItem(item)}\n`);
    }
  }

  if (result.allowlisted.length > 0) {
    process.stdout.write(
      `Matched ${result.allowlisted.length} allowlisted drift item(s) for ${service}:\n`
    );
    for (const item of result.allowlisted) {
      process.stdout.write(`  [allowlisted] ${formatDiffItem(item)}\n`);
    }
  }

  if (!result.ok) {
    console.error(`FAIL: ${service} schema drift check failed (${result.reason})`);
    if (result.unexpected.length > 0) {
      console.error("Unexpected drift items:");
      for (const item of result.unexpected) {
        console.error(`  ${formatDiffItem(item)}`);
      }
    }
    if (result.staleAllowlist.length > 0) {
      console.error(
        "Stale allowlist entries (remove from scripts/prisma-migrate-diff-allowlist.json):"
      );
      for (const entry of result.staleAllowlist) {
        console.error(`  ${formatDiffItem(entry)}`);
      }
    }
    if (result.unexpected.length === 0 && result.staleAllowlist.length === 0 && proc.stdout) {
      console.error(proc.stdout.trim());
    }
    process.exit(1);
  }

  process.stdout.write(`✓ ${service} schema matches migrations (with no unexpected drift)\n`);
}

if (
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  try {
    main();
  } catch (err) {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
