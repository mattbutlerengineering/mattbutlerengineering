#!/usr/bin/env node

/**
 * Finds `packages/*` directories docs/agents-reference.md's "Packages"
 * bullet doesn't name, and `apps/*` directories AGENTS.md's "Project
 * Structure" `apps/` bullet doesn't name, for the weekly claude-md-sync.yml
 * drift check and repo-audit.
 *
 * Unlike root CLAUDE.md (which carries a generic "CLAUDE.md files in each
 * packages/* directory" catch-all, see check-claude-md-package-refs.mjs),
 * docs/agents-reference.md's "Packages" bullet enumerates every package by
 * name in prose, and AGENTS.md's "Project Structure" `apps/` bullet enumerates
 * every app by name in prose, so a new package or app needs an explicit
 * mention there. It didn't get one for `hospitality-sidenav` or `site-nav`
 * (or `apps/shell`) when they were added.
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

/**
 * @param {object} opts
 * @param {string[]} opts.appDirs - directory names under apps/
 * @param {string} opts.appsBullet - the "Project Structure" section's apps bullet line
 * @returns {string[]} app directory names not mentioned in the bullet
 */
export function findUndocumentedApps({ appDirs, appsBullet }) {
  return appDirs.filter((name) => !appsBullet.includes(`\`${name}\``));
}

function readPackagesBullet(docsContent) {
  const marker = "### Packages\n\n- `packages/`";
  const start = docsContent.indexOf(marker);
  if (start === -1) return "";
  const end = docsContent.indexOf("\n", start + marker.length);
  return docsContent.slice(start, end === -1 ? undefined : end);
}

/**
 * Extracts the `- \`apps/\` ...` bullet from `## Project Structure` in AGENTS.md.
 * Returns "" when the heading or bullet is absent so callers fail closed.
 *
 * @param {string} agentsContent
 * @returns {string}
 */
export function readAppsBullet(agentsContent) {
  const match = /^## Project Structure$/m.exec(agentsContent);
  if (!match) return "";
  const sectionStart = match.index + match[0].length;
  const nextHeading = agentsContent.indexOf("\n## ", sectionStart);
  const section = agentsContent.slice(sectionStart, nextHeading === -1 ? undefined : nextHeading);
  return section.split("\n").find((line) => line.startsWith("- `apps/`")) ?? "";
}

function listSubdirs(root, subdir) {
  const dir = path.join(root, subdir);
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const docsContent = fs.readFileSync(path.join(ROOT, "docs", "agents-reference.md"), "utf8");
  const agentsContent = fs.readFileSync(path.join(ROOT, "AGENTS.md"), "utf8");
  const packageFindings = findUndocumentedPackages({
    packageDirs: listSubdirs(ROOT, "packages"),
    packagesBullet: readPackagesBullet(docsContent),
  }).map((name) => `packages/${name} (missing from docs/agents-reference.md)`);
  const appFindings = findUndocumentedApps({
    appDirs: listSubdirs(ROOT, "apps"),
    appsBullet: readAppsBullet(agentsContent),
  }).map((name) => `apps/${name} (missing from AGENTS.md)`);
  const findings = [...packageFindings, ...appFindings];
  for (const finding of findings) process.stdout.write(`${finding}\n`);
  process.exitCode = findings.length === 0 ? 0 : 1;
}
