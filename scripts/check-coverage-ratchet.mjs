#!/usr/bin/env node
/**
 * Coverage floors only rise (ADR-061, docs/adr/ADR-061-coverage-floors-only-rise.md).
 *
 * Compares every number in `.coverage-thresholds.json` and
 * `apps/hospitality/.coverage-thresholds.json` with the same file on the PR
 * base (`git show origin/main:<path>`). Fails when a value decreased or a
 * package override was removed, unless `scripts/coverage-ratchet-waivers.json`
 * holds an entry `{ path, key, value, issue }` for exactly that change
 * (`value: null` waives a removal). Waivers are reviewed and only shrink.
 *
 * Raising a value or adding an override passes. A base that lacks the file
 * (new file) and a checkout with no `origin/main` ref both skip, with the
 * reason printed.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE_REF = "origin/main";
const WAIVERS_PATH = "scripts/coverage-ratchet-waivers.json";

export const THRESHOLD_FILES = [
  ".coverage-thresholds.json",
  "apps/hospitality/.coverage-thresholds.json",
];

/**
 * Numeric leaves of a thresholds document, keyed by dotted path.
 *
 * @param {unknown} node
 * @param {string} [prefix]
 * @returns {Record<string, number>}
 */
export function flattenThresholds(node, prefix = "") {
  if (typeof node === "number") return { [prefix]: node };
  if (node === null || typeof node !== "object") return {};
  return Object.entries(node).reduce(
    (acc, [key, value]) => ({
      ...acc,
      ...flattenThresholds(value, prefix ? `${prefix}.${key}` : key),
    }),
    {}
  );
}

/**
 * @param {{ files: { path: string, base: unknown, head: unknown }[], waivers: { path: string, key: string, value: number | null }[] }} input
 * @returns {string[]} one message per un-waived decrease or removal
 */
export function evaluateRatchet({ files, waivers }) {
  const waived = (path, key, value) =>
    waivers.some((w) => w.path === path && w.key === key && w.value === value);
  const violations = [];
  for (const { path, base, head } of files) {
    if (base === null || base === undefined) continue;
    const before = flattenThresholds(base);
    const after = flattenThresholds(head ?? {});
    for (const [key, was] of Object.entries(before)) {
      const now = after[key];
      if (now === undefined) {
        if (!waived(path, key, null)) {
          violations.push(`${path}: ${key} removed (was ${was}) without a waiver`);
        }
      } else if (now < was && !waived(path, key, now)) {
        violations.push(`${path}: ${key} lowered ${was} -> ${now} without a waiver`);
      }
    }
  }
  return violations;
}

/** @returns {boolean} */
function baseRefExists() {
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", BASE_REF], {
      cwd: root,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * The file's parsed content on the base, or null when the base lacks it.
 *
 * @param {string} path
 */
function readBase(path) {
  const listed = execFileSync("git", ["ls-tree", BASE_REF, "--", path], {
    cwd: root,
    encoding: "utf-8",
  });
  if (listed.trim() === "") return null;
  const spec = `${BASE_REF}:${path}`;
  return JSON.parse(execFileSync("git", ["show", spec], { cwd: root, encoding: "utf-8" }));
}

function readHead(path) {
  const full = join(root, path);
  return existsSync(full) ? JSON.parse(readFileSync(full, "utf-8")) : null;
}

/* c8 ignore start -- CLI entrypoint, exercised by running repo-audit itself */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!baseRefExists()) {
    process.stdout.write(`check-coverage-ratchet: skipped, no ${BASE_REF} ref in this checkout\n`);
    process.exit(0);
  }
  const files = THRESHOLD_FILES.map((path) => ({
    path,
    base: readBase(path),
    head: readHead(path),
  }));
  const waivers = JSON.parse(readFileSync(join(root, WAIVERS_PATH), "utf-8"));
  const violations = evaluateRatchet({ files, waivers });
  if (violations.length > 0) {
    console.error("check-coverage-ratchet: coverage floors only rise (ADR-061).");
    for (const message of violations) console.error(`  ${message}`);
    console.error(`Lowering needs an entry in ${WAIVERS_PATH} (path, key, value, issue).`);
    process.exit(1);
  }
  process.stdout.write(
    `check-coverage-ratchet: ok (${THRESHOLD_FILES.length} files vs ${BASE_REF})\n`
  );
}
/* c8 ignore stop */
