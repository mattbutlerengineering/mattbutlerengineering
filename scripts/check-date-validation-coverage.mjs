#!/usr/bin/env node

/**
 * Fitness guard for the bare-date-regex validation gap fixed for
 * `time-waitlist.ts` and `public-table-map.ts`: a Zod schema field checked
 * only by `/^\d{4}-\d{2}-\d{2}$/` accepts calendar-impossible dates
 * (`2026-02-31`) because the regex checks shape, not calendar validity. One
 * route forwarded such a date straight to Prisma and 500'd; the other fed it
 * to `Date.parse`, which silently rolls it over to a real date instead of
 * rejecting it. Every other date-accepting route in the service already
 * calls `validateDateString` (`@mbe/database`) to catch this — these two
 * just didn't.
 *
 * This scans every schema file under `packages/types/src/schemas` for the
 * same bare regex, finds which route files under `services/*\/src/routes`
 * reference that schema's name, and fails if such a route file never
 * imports `validateDateString`.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { root } from "./dep-graph-discovery.mjs";
import { runCheck } from "./lib/fitness-check.mjs";

const BARE_DATE_REGEX_SOURCE = "regex(/^\\d{4}-\\d{2}-\\d{2}$/)";
const SKIP_DIRS = new Set(["node_modules", "dist", "generated"]);

/** Recursively lists `.ts` source files under `dir` (skips tests, dist, generated). */
export function listSourceFiles(dir, readdir = readdirSync) {
  const out = [];
  const walk = (current) => {
    for (const entry of readdir(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(join(current, entry.name));
      } else if (
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts") &&
        !entry.name.endsWith(".d.ts")
      ) {
        out.push(join(current, entry.name));
      }
    }
  };
  walk(dir);
  return out;
}

/**
 * Names of exported `*Schema` consts whose body contains a field validated
 * only by the bare YYYY-MM-DD regex (no calendar-validity check).
 * @param {{ file: string; source: string }[]} schemaFiles
 */
export function findBareDateRegexSchemaNames(schemaFiles) {
  const names = new Set();
  for (const { source } of schemaFiles) {
    let currentSchema = null;
    for (const line of source.split("\n")) {
      const decl = line.match(/^export const (\w+Schema)\s*=/);
      if (decl) currentSchema = decl[1];
      if (currentSchema && line.includes(BARE_DATE_REGEX_SOURCE)) {
        names.add(currentSchema);
      }
    }
  }
  return names;
}

/**
 * Route files that reference one of `schemaNames` but never call
 * `validateDateString` — the exact gap this check closes.
 * @param {{ file: string; source: string }[]} routeFiles
 * @param {Set<string>} schemaNames
 */
export function findUnguardedRouteFiles(routeFiles, schemaNames) {
  return routeFiles
    .filter(({ source }) => [...schemaNames].some((name) => source.includes(name)))
    .filter(({ source }) => !source.includes("validateDateString"))
    .map(({ file }) => file);
}

/**
 * Endpoint-descriptor indirection: a route that registers via
 * `registerEndpoint(fastify, someEndpoints.xyz, ...)` never mentions the
 * query schema's name directly — `defineEndpoint`'s `query:` field does, in
 * a `packages/types/src/endpoints/*.ts` descriptor file. Collect each such
 * file's exported object name (e.g. `publicAvailabilityEndpoints`) when it
 * references a flagged schema, so route files that use the object — not the
 * schema name — are covered too.
 * @param {{ file: string; source: string }[]} endpointFiles
 * @param {Set<string>} schemaNames
 */
export function findEndpointObjectNamesReferencingSchemas(endpointFiles, schemaNames) {
  const names = new Set();
  for (const { source } of endpointFiles) {
    let currentExport = null;
    for (const line of source.split("\n")) {
      const decl = line.match(/^export const (\w+)\s*=/);
      if (decl) currentExport = decl[1];
      if (currentExport && [...schemaNames].some((name) => line.includes(name))) {
        names.add(currentExport);
      }
    }
  }
  return names;
}

/** @param {string} file */
export function formatFinding(file) {
  return `${file} — uses a bare-date-regex schema but never calls validateDateString (@mbe/database)`;
}

const FAIL_MESSAGE =
  "FAIL: a route validates a calendar date with only the YYYY-MM-DD shape regex.\n" +
  "That accepts impossible dates like 2026-02-31. Call validateDateString (@mbe/database)\n" +
  "on the parsed field and 400 on failure — see scripts/check-date-validation-coverage.mjs.";

/* c8 ignore start -- CLI entrypoint, exercised via repo-audit not unit tests */
const isMain = process.argv[1] && process.argv[1].endsWith("check-date-validation-coverage.mjs");

if (isMain) {
  const schemaDir = join(root, "packages/types/src/schemas");
  const schemaFiles = listSourceFiles(schemaDir).map((file) => ({
    file,
    source: readFileSync(file, "utf-8"),
  }));
  const schemaNames = findBareDateRegexSchemaNames(schemaFiles);

  const endpointsDir = join(root, "packages/types/src/endpoints");
  const endpointFiles = listSourceFiles(endpointsDir).map((file) => ({
    file,
    source: readFileSync(file, "utf-8"),
  }));
  const endpointObjectNames = findEndpointObjectNamesReferencingSchemas(endpointFiles, schemaNames);
  const guardedNames = new Set([...schemaNames, ...endpointObjectNames]);

  const routeFiles = readdirSync(join(root, "services"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((service) => {
      const routesDir = join(root, "services", service.name, "src", "routes");
      try {
        return listSourceFiles(routesDir);
      } catch {
        return [];
      }
    })
    .map((file) => ({ file, source: readFileSync(file, "utf-8") }));

  const findings = findUnguardedRouteFiles(routeFiles, guardedNames);

  process.exit(
    runCheck({
      name: "date validation coverage",
      findings,
      formatFinding,
      passMessage:
        "PASS: every route using a bare-date-regex schema also validates calendar validity.",
      failMessage: FAIL_MESSAGE,
    })
  );
}
/* c8 ignore stop */
