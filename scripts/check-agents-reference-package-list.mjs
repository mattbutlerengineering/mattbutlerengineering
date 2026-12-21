#!/usr/bin/env node

/**
 * Finds `packages/*` directories docs/agents-reference.md's "Packages"
 * bullet doesn't name, for the weekly claude-md-sync.yml drift check.
 *
 * Unlike root CLAUDE.md (which carries a generic "CLAUDE.md files in each
 * packages/* directory" catch-all, see check-claude-md-package-refs.mjs),
 * docs/agents-reference.md's "Packages" bullet enumerates every package by
 * name in prose, so a new package needs an explicit mention there. It
 * didn't get one for `hospitality-sidenav` or `site-nav` when they were
 * added.
 *
 * Hermetic: reads only the repo tree (via the CLI entry point below).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

/**
 * @param {object} opts
 * @param {string[]} opts.packageDirs - directory names under packages/
 * @param {string} opts.packagesBullet - the "Packages" section's bullet text
 * @returns {string[]} package directory names not mentioned in the bullet
 */
export function findUndocumentedPackages({ packageDirs, packagesBullet }) {
  return packageDirs.filter((name) => !packagesBullet.includes(`\`${name}\``));
}

function readPackagesBullet(docsContent) {
  const marker = "### Packages\n\n- `packages/`";
  const start = docsContent.indexOf(marker);
  if (start === -1) return "";
  const end = docsContent.indexOf("\n", start + marker.length);
  return docsContent.slice(start, end === -1 ? undefined : end);
}

function listPackageDirs(root) {
  const dir = path.join(root, "packages");
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const docsContent = fs.readFileSync(path.join(ROOT, "docs", "agents-reference.md"), "utf8");
  const findings = findUndocumentedPackages({
    packageDirs: listPackageDirs(ROOT),
    packagesBullet: readPackagesBullet(docsContent),
  });
  for (const finding of findings) process.stdout.write(`${finding}\n`);
  process.exitCode = findings.length === 0 ? 0 : 1;
}
