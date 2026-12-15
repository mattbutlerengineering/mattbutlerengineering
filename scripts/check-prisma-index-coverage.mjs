#!/usr/bin/env node
/**
 * Prisma foreign-key index coverage (#12081, tracker #12028).
 *
 * Postgres does not index the referencing side of a foreign key. An unindexed
 * FK scalar makes every join, cascade delete and parent lookup a sequential
 * scan. This check parses each service's `schema.prisma` and fails when a
 * relation FK (or a `venueId` / `tenantId` column, the tenancy keys every
 * query filters on) is not the leading column of an `@@index`, `@@unique`,
 * `@@id`, field-level `@id` or `@unique`. A composite FK must be covered as a
 * unit: an index whose leading columns are exactly the FK's columns.
 *
 * Existing gaps live in `scripts/prisma-index-coverage-allowlist.json`
 * (`{ "<service>": ["Model.field", ...] }`). The list only shrinks: a new gap
 * fails, and an entry that is now covered fails until removed. Adding an index
 * is a migration and belongs to a burn-down issue that needs migration-reviewer,
 * not to this check. Rationale: docs/adr/ADR-069 ("Index coverage").
 *
 * Usage: node scripts/check-prisma-index-coverage.mjs [--generate]
 *        [--root <dir>] [--allowlist <file>]
 *
 * `--generate` rewrites the allowlist from the current schemas.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = join(HERE, "..");
const DEFAULT_ALLOWLIST = join(HERE, "prisma-index-coverage-allowlist.json");

export const SCHEMA_PATHS = [
  "services/agent/prisma/schema.prisma",
  "services/reservations/prisma/schema.prisma",
  "services/users/prisma/schema.prisma",
];

/** Scalar columns audited even without a `@relation`. */
const TENANCY_COLUMNS = new Set(["venueId", "tenantId"]);

/** Leading-to-trailing column names of an `[a, b(sort: Desc)]` argument. */
function columnList(raw) {
  return raw
    .replace(/\([^)]*\)/g, "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** The first `[...]` list in a block attribute, e.g. `@@index([a, b], map: "x")`. */
function attributeColumns(line) {
  const match = /@@(?:index|unique|id)\(\s*(?:fields:\s*)?\[([^\]]*)\]/.exec(line);
  return match ? columnList(match[1]) : undefined;
}

/**
 * @param {string} text schema.prisma contents
 * @returns {{ name: string, relations: string[][], tenancy: string[], indexes: string[][] }[]}
 */
export function parseModels(text) {
  const stripped = text.replace(/\/\/.*$/gm, "");
  const models = [];
  for (const block of stripped.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const relations = [];
    const tenancy = [];
    const indexes = [];
    for (const raw of block[2].split("\n")) {
      const line = raw.trim();
      if (line.startsWith("@@")) {
        const columns = attributeColumns(line);
        if (columns) indexes.push(columns);
        continue;
      }
      const field = /^(\w+)\s+\S+(.*)$/.exec(line);
      if (!field) continue;
      const [, name, attrs] = field;
      if (/@id\b|@unique\b/.test(attrs)) indexes.push([name]);
      const fk = /@relation\([^)]*fields:\s*\[([^\]]*)\]/.exec(attrs);
      if (fk) relations.push(columnList(fk[1]));
      else if (TENANCY_COLUMNS.has(name)) tenancy.push(name);
    }
    models.push({ name: block[1], relations, tenancy, indexes });
  }
  return models;
}

const sameSet = (a, b) => a.length === b.length && a.every((column) => b.includes(column));

const isCovered = (indexes, columns) =>
  indexes.some(
    (index) => index.length >= columns.length && sameSet(index.slice(0, columns.length), columns)
  );

/**
 * @param {ReturnType<typeof parseModels>} models
 * @returns {{ key: string }[]} one entry per uncovered FK, keyed `Model.field` (`Model.a,b` for composite)
 */
export function findUnindexedForeignKeys(models) {
  const gaps = [];
  for (const model of models) {
    const audited = [...model.relations, ...model.tenancy.map((column) => [column])];
    const seen = new Set();
    for (const columns of audited) {
      const key = `${model.name}.${columns.join(",")}`;
      if (seen.has(key) || isCovered(model.indexes, columns)) continue;
      seen.add(key);
      gaps.push({ key });
    }
  }
  return gaps;
}

/**
 * @param {{ gaps: { service: string, key: string }[], allowlist: Record<string, string[]>, modelCount: number, modelCountsByService?: Record<string, number> }} input
 * @returns {{ problems: string[] }}
 */
export function evaluateCoverage({ gaps, allowlist, modelCount, modelCountsByService = {} }) {
  const problems = [];
  if (modelCount === 0)
    problems.push("no models parsed from any schema.prisma (refusing to pass vacuously)");
  // The global check above is a sum across services, so one service whose
  // schema parses to zero models passes vacuously whenever the others are
  // non-empty. Check each service on its own too.
  for (const [service, count] of Object.entries(modelCountsByService)) {
    if (count === 0)
      problems.push(
        `${service}: no models parsed from its schema.prisma (refusing to pass vacuously)`
      );
  }
  const gapIds = new Set(gaps.map((gap) => `${gap.service} ${gap.key}`));
  const allowed = new Set(
    Object.entries(allowlist).flatMap(([service, keys]) => keys.map((key) => `${service} ${key}`))
  );
  for (const id of gapIds) {
    if (!allowed.has(id))
      problems.push(
        `${id}: foreign key has no covering index (add one in a migration, or see ADR-069)`
      );
  }
  for (const id of allowed) {
    if (!gapIds.has(id)) problems.push(`${id}: now covered, remove it from the allowlist`);
  }
  return { problems };
}

/* c8 ignore start -- CLI entrypoint */
function readSchemas(root) {
  return SCHEMA_PATHS.map((path) => ({
    service: dirname(dirname(path)),
    models: parseModels(readFileSync(join(root, path), "utf8")),
  }));
}

function argValue(argv, flag, fallback) {
  const at = argv.indexOf(flag);
  return at === -1 ? fallback : argv[at + 1];
}

function main(argv) {
  const root = argValue(argv, "--root", DEFAULT_ROOT);
  const allowlistPath = argValue(argv, "--allowlist", DEFAULT_ALLOWLIST);
  const schemas = readSchemas(root);
  const gaps = schemas.flatMap(({ service, models }) =>
    findUnindexedForeignKeys(models).map((gap) => ({ service, key: gap.key }))
  );
  if (argv.includes("--generate")) {
    const generated = Object.fromEntries(
      schemas.map(({ service }) => [
        service,
        gaps.filter((gap) => gap.service === service).map((gap) => gap.key),
      ])
    );
    writeFileSync(allowlistPath, `${JSON.stringify(generated, null, 2)}\n`);
    process.stdout.write(`check-prisma-index-coverage: wrote ${gaps.length} allowlisted gap(s)\n`);
    return 0;
  }
  const allowlist = JSON.parse(readFileSync(allowlistPath, "utf8"));
  const modelCount = schemas.reduce((sum, { models }) => sum + models.length, 0);
  const modelCountsByService = Object.fromEntries(
    schemas.map(({ service, models }) => [service, models.length])
  );
  const { problems } = evaluateCoverage({ gaps, allowlist, modelCount, modelCountsByService });
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-prisma-index-coverage: ${problem}`);
    return 1;
  }
  process.stdout.write(
    `check-prisma-index-coverage: ok (${modelCount} models, ${gaps.length} allowlisted gap(s))\n`
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(`check-prisma-index-coverage: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
/* c8 ignore stop */
