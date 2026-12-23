#!/usr/bin/env node

/**
 * discover-rls-integration-suites.mjs — discovers every DATABASE_URL-gated
 * Vitest suite in `services/reservations/src` so `ci.yml` never keeps a
 * hardcoded list that causes cross-PR merge conflicts (ADR-074, #13167).
 *
 * Prints one POSIX-normalized, service-relative path per line (sorted).
 * Fails closed (exit 1) when zero suites are found.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SERVICE_DIR = resolve(__dirname, "../services/reservations");
const DATABASE_URL_GATE = /describe\.skipIf\(\s*!\s*DATABASE_URL\s*\)/;

/**
 * Recursively find all `*.test.ts` files under `<serviceDir>/src` that gate
 * execution on `describe.skipIf(!DATABASE_URL)`.
 * @param {string} [serviceDir]
 * @returns {string[]} sorted POSIX paths relative to `serviceDir`
 */
export function discoverRlsIntegrationSuites(serviceDir = DEFAULT_SERVICE_DIR) {
  const srcDir = join(serviceDir, "src");
  const suites = [];

  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith(".test.ts")) {
        if (DATABASE_URL_GATE.test(readFileSync(full, "utf8"))) {
          suites.push(relative(serviceDir, full).split(sep).join("/"));
        }
      }
    }
  };

  walk(srcDir);
  suites.sort();
  return suites;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const serviceDir = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_SERVICE_DIR;
  const suites = discoverRlsIntegrationSuites(serviceDir);
  if (suites.length === 0) {
    process.stderr.write(
      `::error::No DATABASE_URL-gated integration suites discovered under ${serviceDir}/src\n`
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(`${suites.join("\n")}\n`);
  }
}
