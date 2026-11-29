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

/**
 * Name of the generated shipped-run ignore file. Ignore patterns resolve
 * relative to the ignore file's directory, so it must live in the repo root (a
 * tmpdir file silently matches nothing). The name is FIXED, with no pid: the
 * experimental CLI's cache bucket id hashes the `--ignore-path` list, so a name
 * that varies per run can never hit a warm cache. Gitignored -- see runCheck
 * for why it is left in place rather than removed.
 */
export const IGNORE_FILE_NAME = ".check-prettier.ignore";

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
    // ci.yml's Build job and its `docs-format` job both restore
    // node_modules/.cache/prettier, but prettier only SKIPS unchanged files
    // when `--cache` is passed. Without it the restore was dead weight and the
    // check re-read the whole repo on every run (54.7s of the audit step's 69s
    // on run 46182678874). #10437 added `--cache`; this is the other half.
    //
    // `--experimental-cli` is the CLI that can actually hit a warm cache here.
    // It never ignored one -- its `cacheVersion` hashes the resolved
    // `--ignore-path` list, and `runCheck` used to hand it a filename
    // containing `process.pid`, so the bucket id rotated every invocation.
    // With IGNORE_FILE_NAME fixed it wins on both axes. It parallelises the
    // cold pass, so there is no cache-miss penalty to trade. The measured pair
    // lives in ci-prettier-cache.test.mjs rather than being repeated here --
    // two copies of a figure taken on different runs is how this file ended up
    // quoting four different cold costs.
    "--experimental-cli",
    "--cache",
    // No `--cache-strategy`: the experimental CLI DELETED the option and exits
    // non-zero if it is passed ("the metadata strategy is no longer
    // supported"). That deletion is what keeps the safety argument intact --
    // content hashing is its only strategy, so a fresh CI checkout's new mtimes
    // are irrelevant and a file whose content changed is always re-checked.
    // Its cache also honours a cached FALSE verdict, so a misformatted file is
    // reported, not skipped. Verified at source level and with an
    // mtime-held/content-changed probe; see ci-prettier-cache.test.mjs.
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
  const ignoreFile = path.join(root, IGNORE_FILE_NAME);
  // Written atomically and deliberately NOT removed. `process.pid` used to be
  // in the name so two concurrent runs could not share one path; now that the
  // name is fixed they do share it, and DELETING it is the half that would
  // race. Prettier reads the ignore file once at startup and treats an
  // unreadable one as empty, so a delete landing in another run's startup would
  // silently re-check shipped-run markdown. A rename is atomic, so a concurrent
  // reader sees either the old file or the new one and never a partial write,
  // and two runs over one tree write identical bytes anyway.
  const tmpFile = `${ignoreFile}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpFile, `${shippedRunIgnoreLines(tracked).join("\n")}\n`);
    fs.renameSync(tmpFile, ignoreFile);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
  const result = spawnSync(
    path.join(root, "node_modules/.bin/prettier"),
    prettierArgs(ignoreFile, targets),
    {
      cwd: root,
      stdio: "inherit",
    }
  );
  return result.status ?? 1;
}

function main() {
  // No CLI args in production use (`pnpm check:prettier` passes none); a test
  // passes an explicit target list to scope the scan instead of checking the
  // whole repo on every run.
  const argTargets = process.argv.slice(2);
  process.exitCode = runCheck(argTargets.length > 0 ? argTargets : undefined);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
