#!/usr/bin/env node

/**
 * Architecture fitness test: no chaos-agent synthetic-bug marker in
 * production source. `packages/agent-core/src/synthetic-bug-seeder.ts`
 * (`scripts/chaos-agent.mjs`'s injector, #2927) writes these markers into a
 * target file so a chaos PR's own branch can be checked for the seeded bug.
 * Per that module's own doc comment, "chaos PRs are never merged" — but
 * nothing enforced it: #10753 ("chore(chaos): seed synthetic scout-todo in
 * apps/marketing/src/components/ContactSection.tsx") merged to main with its
 * injected `// FIXME: Chaos Agent synthetic issue...` comment still in place,
 * and it survived every later rewrite of that file (most recently #14056,
 * an unrelated edge-caching change) because nothing ever looked for it again.
 *
 * Usage: node scripts/check-no-chaos-markers.mjs [--root <dir>]
 * Exit code: 0 when clean, 1 otherwise.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACE_DIRS = ["services", "packages", "apps"];
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const NON_PRODUCTION = /(?:\.d\.ts$|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)__tests__\/)/;
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", ".turbo", ".next", "generated"]);

/**
 * The seeder's own catalog, which legitimately holds every marker literally.
 * `scripts/chaos-agent.mjs` only imports from it, so it is outside
 * `WORKSPACE_DIRS` scope and needs no entry here.
 */
const EXCLUDED_FILES = new Set(["packages/agent-core/src/synthetic-bug-seeder.ts"]);

const CHAOS_MARKER =
  /CHAOS-ERROR|CHAOS-REGRESSION|CHAOS-LINT|chaosUnusedBinding|Chaos Agent synthetic/;

/** Pure scan of one file's text — returns the 1-indexed lines carrying a chaos marker. */
export function findChaosMarkers(text) {
  return text
    .split("\n")
    .map((line, index) => (CHAOS_MARKER.test(line) ? index + 1 : null))
    .filter((line) => line !== null);
}

/** Production source files (repo-relative, forward slashes) under `src/` of each workspace. */
function listSourceFiles(root) {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      if (SKIPPED_DIRS.has(entry.name)) return [];
      const path = join(dir, entry.name);
      return entry.isDirectory() ? walk(path) : [path];
    });
  return WORKSPACE_DIRS.flatMap((group) => {
    const groupDir = join(root, group);
    if (!existsSync(groupDir)) return [];
    return readdirSync(groupDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(groupDir, entry.name, "src")))
      .flatMap((entry) => walk(join(groupDir, entry.name, "src")));
  })
    .map((path) => relative(root, path).split("\\").join("/"))
    .filter(
      (path) => SOURCE_FILE.test(path) && !NON_PRODUCTION.test(path) && !EXCLUDED_FILES.has(path)
    )
    .sort();
}

/** Scans the tree: `{ scanned, hits }` where hits is path -> [line, ...]. */
function scanTree(root = DEFAULT_ROOT) {
  const files = listSourceFiles(root);
  const hits = {};
  for (const file of files) {
    const found = findChaosMarkers(readFileSync(join(root, file), "utf-8"));
    if (found.length > 0) hits[file] = found;
  }
  return { scanned: files.length, hits };
}

function rootFromArgs(argv) {
  const index = argv.indexOf("--root");
  return index === -1 ? DEFAULT_ROOT : argv[index + 1];
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-no-chaos-markers.mjs");

if (isMain) {
  const root = rootFromArgs(process.argv);
  const { scanned, hits } = scanTree(root);

  if (scanned === 0) {
    process.exit(
      runCheck({
        name: "No chaos markers",
        findings: [{ message: "scanned 0 files — a scan that matches nothing is not a pass" }],
        formatFinding: (f) => f.message,
      })
    );
  }

  const findings = Object.entries(hits).flatMap(([file, lines]) =>
    lines.map((line) => ({ text: `${file}:${line}` }))
  );

  process.exit(
    runCheck({
      name: "No chaos markers",
      findings,
      formatFinding: (f) => f.text,
      passMessage: `PASS: scanned ${scanned} files; no chaos-agent marker outside the seeder.`,
      failMessage:
        "FAIL: a chaos-agent synthetic-bug marker landed in production source. " +
        "Chaos PRs must never merge (#2927) — revert the injected change instead of editing around it:",
    })
  );
}
