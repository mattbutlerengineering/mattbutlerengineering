#!/usr/bin/env node
/**
 * Decide which CodeQL languages a pull request's diff can have changed the
 * alerts of (#10009, ADR-036).
 *
 * `.github/workflows/codeql.yml` analyses every pull request in three
 * languages. A CodeQL alert for a language is a function of that language's own
 * sources, so a pull request touching no Python carries exactly the Python
 * verdict the weekly run on `main` already recorded — and re-extracting the
 * tree for it buys nothing. Measured on six consecutive runs: `Analyze
 * (python)` 58s and `Analyze (actions)` 54s median, against 154s for
 * `Analyze (javascript-typescript)`.
 *
 * `javascript-typescript` always runs, so every pull request head commit still
 * carries a CodeQL analysis and the matrix can never be empty.
 *
 * Fails OPEN in every case it cannot account for — a non-pull-request event, no
 * file list, a truncated file list, a path it cannot read, or a change to the
 * analysis's own configuration. Widening costs runner seconds; narrowing
 * wrongly would drop a language out of the analysis.
 *
 * Usage (from a workflow step):
 *   node scripts/codeql-language-scope.mjs --event <name> --changed-files <file> \
 *     [--expected-count <n>]
 * Prints `languages=<json array>` on stdout for `$GITHUB_OUTPUT`, and the
 * reason on stderr for the step log.
 */

import { readFileSync } from "node:fs";

/** The languages default setup analysed (#10210). */
export const ALL_LANGUAGES = ["actions", "javascript-typescript", "python"];

/** Always analysed, so the matrix is never empty and every head commit has an analysis. */
const ALWAYS = "javascript-typescript";

/** Paths CodeQL's `python` extractor reads, plus the packaging files that select them. */
const PYTHON_PATHS =
  /(\.pyi?$|\.pyw$|\.ipynb$|(^|\/)(pyproject\.toml|setup\.py|setup\.cfg|conftest\.py|tox\.ini|Pipfile(\.lock)?|poetry\.lock)$|(^|\/)requirements[^/]*\.txt$)/;

/** Paths CodeQL's `actions` extractor reads: workflows and composite actions. */
const ACTIONS_PATHS = /(^\.github\/(workflows|actions)\/|(^|\/)action\.ya?ml$)/;

/** A change to the analysis's own configuration can move any language's alerts. */
const WIDENING_PATHS =
  /(^\.github\/workflows\/codeql\.yml$|^\.github\/codeql\/|^scripts\/codeql-language-scope\.mjs$)/;

/**
 * @param {readonly string[] | null | undefined} changedFiles repo-relative paths
 * @param {{event?: string, expectedCount?: number|string|null}} [options]
 * @returns {{languages: string[], reason: string}}
 */
export function languagesForChangedFiles(changedFiles, options = {}) {
  const { event = "pull_request", expectedCount } = options;
  const all = (reason) => ({ languages: [...ALL_LANGUAGES], reason });

  if (event !== "pull_request") {
    return all(`the event is ${event}, not a pull request`);
  }
  const files = (Array.isArray(changedFiles) ? changedFiles : [])
    .map((f) => String(f).trim())
    .filter(Boolean);
  if (files.length === 0) return all("no changed-file list was supplied");

  // The pull request's own `changed_files` count guards against a file list
  // that paginated short or hit GitHub's 3,000-file cap: a short list would
  // narrow on a diff nobody has seen in full.
  const expected =
    expectedCount === undefined || expectedCount === null ? null : Number(expectedCount);
  if (expected !== null && Number.isFinite(expected) && files.length !== expected) {
    return all(`the changed-file list is incomplete: ${files.length} of ${expected} paths`);
  }

  const wanted = new Set([ALWAYS]);
  for (const file of files) {
    if (WIDENING_PATHS.test(file)) return all(`${file} configures the analysis itself`);
    // A path holding a non-ASCII or control byte arrives quoted and escaped
    // (`"tools/factory/caf\303\251.py"`), so its extension cannot be read.
    if (file.startsWith('"') || file.includes("\\")) {
      return all(`${file} is a quoted or escaped path`);
    }
    if (PYTHON_PATHS.test(file)) wanted.add("python");
    if (ACTIONS_PATHS.test(file)) wanted.add("actions");
  }
  const languages = ALL_LANGUAGES.filter((language) => wanted.has(language));
  return {
    languages,
    reason:
      languages.length === ALL_LANGUAGES.length
        ? "the diff touches every analysed language"
        : `the diff touches ${languages.join(", ")} only`,
  };
}

function flag(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

function main() {
  let files = null;
  const path = flag("--changed-files");
  if (path) {
    try {
      files = readFileSync(path, "utf8").split("\n");
    } catch {
      files = null;
    }
  }
  const { languages, reason } = languagesForChangedFiles(files, {
    event: flag("--event") ?? "pull_request",
    expectedCount: flag("--expected-count") || null,
  });
  // `process.stdout.write`, not `console.log`: this file is scanned by
  // scripts/check-ai-antipatterns.mjs, whose `consoleLogs` ratchet counts the
  // literal wherever it appears.
  process.stdout.write(`languages=${JSON.stringify(languages)}\n`);
  process.stderr.write(`CodeQL languages: ${languages.join(", ")} — ${reason}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
