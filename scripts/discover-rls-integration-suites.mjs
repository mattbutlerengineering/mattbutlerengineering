#!/usr/bin/env node

/**
 * discover-rls-integration-suites.mjs — auto-discovers every DATABASE_URL-gated
 * Vitest integration suite under `services/reservations/src` (#13167).
 *
 * Replaces the hardcoded file list in `.github/workflows/ci.yml`'s
 * `Run RLS integration suites against the owner role` step, which was a
 * recurring merge-conflict hotspot across concurrent PRs.
 *
 * Zero workspace or third-party dependencies. Fails closed (exit 1) when 0
 * suites are discovered so a broken path or regex never turns the RLS step
 * into a silent no-op.
 */

import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SERVICE_ROOT = resolve(__dirname, "../services/reservations");

export const DATABASE_URL_GATE_RE = /describe\.skipIf\(\s*!\s*(?:process\.env\.)?DATABASE_URL\s*\)/;

function walkTestFiles(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTestFiles(fullPath, out);
    } else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
      out.push(fullPath);
    }
  }
}

/**
 * Return sorted POSIX-normalized paths (relative to `serviceRoot`) for every
 * `*.test.ts` file under `<serviceRoot>/src` matching `DATABASE_URL_GATE_RE`.
 * @param {string} [serviceRoot]
 * @returns {string[]}
 */
export function discoverRlsIntegrationSuites(serviceRoot = DEFAULT_SERVICE_ROOT) {
  const srcDir = join(serviceRoot, "src");
  if (!existsSync(srcDir)) return [];

  const files = [];
  walkTestFiles(srcDir, files);

  const suites = [];
  for (const fullPath of files) {
    const content = readFileSync(fullPath, "utf8");
    if (DATABASE_URL_GATE_RE.test(content)) {
      suites.push(relative(serviceRoot, fullPath).split(sep).join("/"));
    }
  }

  return suites.sort();
}

function parseServiceRoot(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--service-root" && argv[i + 1]) {
      return resolve(argv[i + 1]);
    }
  }
  return DEFAULT_SERVICE_ROOT;
}

function isMainModule() {
  try {
    if (!process.argv[1]) return false;
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const serviceRoot = parseServiceRoot(process.argv.slice(2));
  const suites = discoverRlsIntegrationSuites(serviceRoot);
  if (suites.length === 0) {
    process.stderr.write(
      `discover-rls-integration-suites: found 0 DATABASE_URL-gated suites under ${serviceRoot}\n`
    );
    process.exit(1);
  }
  process.stdout.write(`${suites.join("\n")}\n`);
}
