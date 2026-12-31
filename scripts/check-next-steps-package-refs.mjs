#!/usr/bin/env node

/**
 * docs/NEXT_STEPS.md lists completed work by package path (e.g.
 * `packages/ui`). It drifted: packages/ui and packages/shared-layout were
 * consolidated into packages/rialto during the Rialto rollout, but the doc
 * kept listing them as done (mbe-auditor Friday docs-freshness lens).
 *
 * Usage: node scripts/check-next-steps-package-refs.mjs
 */

import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Every `packages/<name>` reference in `content` whose package no longer exists. */
export function findDeletedPackageRefs(content, { packagesDir = join(ROOT, "packages") } = {}) {
  const seen = new Set();
  const missing = [];
  for (const match of content.matchAll(/\bpackages\/([a-z0-9][a-z0-9-]*)\b/g)) {
    const name = match[1];
    if (seen.has(name)) continue;
    seen.add(name);
    if (!existsSync(join(packagesDir, name))) missing.push(name);
  }
  return missing;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const content = readFileSync(join(ROOT, "docs/NEXT_STEPS.md"), "utf8");
  const missing = findDeletedPackageRefs(content);
  if (missing.length > 0) {
    process.stderr.write(
      `docs/NEXT_STEPS.md references packages that no longer exist: ${missing.join(", ")}\n`
    );
    process.exit(1);
  }
  process.stdout.write("docs/NEXT_STEPS.md package references are all live.\n");
}
