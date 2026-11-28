#!/usr/bin/env node
/**
 * `pnpm check:prettier` entry (#9078): `prettier --check` over the repo and
 * `.claude` markdown, minus the markdown of SHIPPED pipeline runs.
 *
 * `.prettierignore` is static and cannot tell a shipped run (has `retro.md`)
 * from a live one, so the shipped run directories are computed from
 * `git ls-files` and handed to prettier as an extra ignore file. Only `*.md`
 * under a shipped run is skipped; a live run and every other file stay
 * checked. Write paths (lint-staged `prettier --write`) never go through here.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { shippedRunDirs } from "./lib/shipped-runs.mjs";

export const PRETTIER_TARGETS = [".", ".claude/**/*.md"];
// Passing any --ignore-path replaces prettier's defaults, so name both.
const BASE_IGNORE_FILES = [".gitignore", ".prettierignore"];

/** @param {string[]} files tracked repo-relative posix paths */
export function shippedRunIgnoreLines(files) {
  return shippedRunDirs(files).map((dir) => `${dir}/**/*.md`);
}

/**
 * @param {string} [extraIgnorePath]
 * @param {string[]} [targets] defaults to the full PRETTIER_TARGETS scan; a
 *   test narrows this to avoid re-scanning the whole repo per run (#10381).
 */
export function prettierArgs(extraIgnorePath, targets = PRETTIER_TARGETS) {
  const ignores = [...BASE_IGNORE_FILES, ...(extraIgnorePath ? [extraIgnorePath] : [])];
  return [
    "--check",
    // ci.yml's Build job restores node_modules/.cache/prettier before
    // `pnpm repo-audit`, but prettier only SKIPS unchanged files when
    // `--cache` is passed. Without it the restore was dead weight and the
    // check re-read the whole repo on every run (54.7s of the audit step's
    // 69s on run 46182678874). `--experimental-cli` is deliberately absent:
    // it maintains a cache bucket but never skips from it, so it silently
    // undoes this. Pinned by scripts/__tests__/ci-prettier-cache.test.mjs.
    "--cache",
    // Not the default `metadata` (mtime + size): a fresh CI checkout gives
    // every file a new mtime, so a restored cache would never hit. Content
    // hashing is also why a restored cache cannot false-pass -- a file whose
    // content changed is re-checked however old the cache is.
    "--cache-strategy",
    "content",
    ...ignores.flatMap((p) => ["--ignore-path", p]),
    ...targets,
  ];
}

/** @param {string[]} [targets] see {@link prettierArgs} */
export function runCheck(targets = PRETTIER_TARGETS) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const tracked = execFileSync("git", ["ls-files", "docs/features", "docs/fixes"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
  // Ignore patterns resolve relative to the ignore file's directory, so it
  // must live in the repo root (a tmpdir file silently matches nothing).
  const ignoreFile = path.join(root, `.check-prettier-${process.pid}.ignore`);
  try {
    fs.writeFileSync(ignoreFile, `${shippedRunIgnoreLines(tracked).join("\n")}\n`);
    const result = spawnSync(
      path.join(root, "node_modules/.bin/prettier"),
      prettierArgs(ignoreFile, targets),
      {
        cwd: root,
        stdio: "inherit",
      }
    );
    return result.status ?? 1;
  } finally {
    fs.rmSync(ignoreFile, { force: true });
  }
}

function main() {
  // No CLI args in production use (`pnpm check:prettier` passes none); a test
  // passes an explicit target list to scope the scan instead of checking the
  // whole repo on every run.
  const argTargets = process.argv.slice(2);
  process.exitCode = runCheck(argTargets.length > 0 ? argTargets : undefined);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
