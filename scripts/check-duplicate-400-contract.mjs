#!/usr/bin/env node

/**
 * Fitness guard for the users-API duplicate-email gap: a create route's
 * schema can document "400: ... already exists" for a unique field while
 * the handler has no catch for the Prisma unique-constraint error, so the
 * real response falls through to the generic error handler (409, or 500
 * for a non-Prisma rejection) instead of the documented 400. `guests.ts`,
 * `tables.ts` and `venues.ts` all catch `error.message.includes("Unique
 * constraint")` and return 400 to honor this; this scans every route file
 * for the same documented 400 phrasing and fails if that file never catches
 * the unique-constraint error to match it.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { root } from "./dep-graph-discovery.mjs";
import { listSourceFiles } from "./check-date-validation-coverage.mjs";
import { runCheck } from "./lib/fitness-check.mjs";

const DUPLICATE_400_DESCRIPTION = /description:\s*"Invalid request body or [^"]*already exists"/;
const ENDPOINT_DUPLICATE_400 = /problem\(\s*"Invalid request body or [^"]*already exists"/;
const UNIQUE_CONSTRAINT_CATCH = "Unique constraint";

/**
 * Names of exported endpoint objects (`packages/types/src/endpoints/*.ts`)
 * that document a 400-on-duplicate through the centralized `registerEndpoint`
 * pattern, where the description lives outside the route file.
 * @param {{ file: string; source: string }[]} endpointFiles
 */
export function findEndpointObjectsDocumentingDuplicate400(endpointFiles) {
  const names = new Set();
  for (const { source } of endpointFiles) {
    let currentExport = null;
    for (const line of source.split("\n")) {
      const decl = line.match(/^export const (\w+)\s*=/);
      if (decl) currentExport = decl[1];
      if (currentExport && ENDPOINT_DUPLICATE_400.test(line)) names.add(currentExport);
    }
  }
  return names;
}

/**
 * Route files whose schema documents a 400-on-duplicate contract (inline, or
 * via a referenced endpoint object) but never catch the unique-constraint
 * error that would produce it.
 * @param {{ file: string; source: string }[]} routeFiles
 * @param {Set<string>} [duplicateEndpointNames]
 */
export function findRoutesMissingUniqueConstraintCatch(
  routeFiles,
  duplicateEndpointNames = new Set()
) {
  const referencesDuplicateEndpoint = (source) =>
    [...duplicateEndpointNames].some((name) => new RegExp(`\\b${name}\\.`).test(source));
  return routeFiles
    .filter(
      ({ source }) => DUPLICATE_400_DESCRIPTION.test(source) || referencesDuplicateEndpoint(source)
    )
    .filter(({ source }) => !source.includes(UNIQUE_CONSTRAINT_CATCH))
    .map(({ file }) => file);
}

/** @param {string} file */
export function formatFinding(file) {
  return `${file} — documents a 400 on duplicate but never catches "Unique constraint"`;
}

const FAIL_MESSAGE =
  'FAIL: a route\'s schema documents "400: ... already exists" but the handler never\n' +
  "catches the Prisma unique-constraint error, so a duplicate falls through to the\n" +
  "generic error handler (409/500) instead of the documented 400 — see\n" +
  "scripts/check-duplicate-400-contract.mjs.";

/* c8 ignore start -- CLI entrypoint, exercised via repo-audit not unit tests */
const isMain = process.argv[1] && process.argv[1].endsWith("check-duplicate-400-contract.mjs");

if (isMain) {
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

  const endpointFiles = listSourceFiles(join(root, "packages/types/src/endpoints")).map((file) => ({
    file,
    source: readFileSync(file, "utf-8"),
  }));
  const findings = findRoutesMissingUniqueConstraintCatch(
    routeFiles,
    findEndpointObjectsDocumentingDuplicate400(endpointFiles)
  );

  process.exit(
    runCheck({
      name: "duplicate 400 contract",
      findings,
      formatFinding,
      passMessage:
        "PASS: every documented 400-on-duplicate route catches the unique-constraint error.",
      failMessage: FAIL_MESSAGE,
    })
  );
}
/* c8 ignore stop */
