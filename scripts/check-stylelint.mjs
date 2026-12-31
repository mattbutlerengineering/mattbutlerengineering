#!/usr/bin/env node

/**
 * Architecture fitness test (ADR-090): stylesheets follow `stylelint.config.js`, and the debt in
 * `stylelint-suppressions.json` matches what the files hold. Stylelint's own suppressions fail on
 * a new violation but stay silent when a fix leaves a count too high, so this compares both ways.
 *
 * Usage: node scripts/check-stylelint.mjs [--prune]
 *   --prune  lower the recorded counts after fixing debt; it never raises or adds one
 * Exit code: 0 when counts match, 1 otherwise.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import stylelint from "stylelint";
import { runCheck } from "./lib/fitness-check.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = "{apps,packages}/*/src/**/*.css";
const SUPPRESSIONS = join(ROOT, "stylelint-suppressions.json");

/** `{ file: { rule: { count } } }`, the shape of the suppressions file. */
function countByFileAndRule(results) {
  return Object.fromEntries(
    results
      .filter((result) => result.warnings.length > 0)
      .map((result) => {
        const rules = result.warnings.map((warning) => warning.rule);
        const byRule = [...new Set(rules)].map((rule) => [
          rule,
          { count: rules.filter((other) => other === rule).length },
        ]);
        return [relative(ROOT, result.source).split(sep).join("/"), Object.fromEntries(byRule)];
      })
  );
}

const countOf = (record, file, rule) => record[file]?.[rule]?.count ?? 0;

export function compareWithSuppressions(actual, allowed) {
  const files = [...new Set([...Object.keys(actual), ...Object.keys(allowed)])].sort();
  return files.flatMap((file) =>
    [...new Set([...Object.keys(actual[file] ?? {}), ...Object.keys(allowed[file] ?? {})])]
      .map((rule) => ({
        file,
        rule,
        actual: countOf(actual, file, rule),
        allowed: countOf(allowed, file, rule),
      }))
      .filter((entry) => entry.actual !== entry.allowed)
  );
}

export function pruneSuppressions(actual, allowed) {
  return Object.fromEntries(
    Object.entries(allowed)
      .map(([file, rules]) => [
        file,
        Object.fromEntries(
          Object.entries(rules)
            .map(([rule, { count }]) => [
              rule,
              { count: Math.min(count, countOf(actual, file, rule)) },
            ])
            .filter(([, entry]) => entry.count > 0)
        ),
      ])
      .filter(([, rules]) => Object.keys(rules).length > 0)
  );
}

/**
 * Every finding, recorded debt included. The Node API applies `stylelint-suppressions.json` by
 * itself, so point it at an empty record to see the true counts.
 */
async function lintEverything() {
  const dir = mkdtempSync(join(tmpdir(), "stylelint-"));
  const empty = join(dir, "none.json");
  writeFileSync(empty, "{}");
  try {
    const { results } = await stylelint.lint({
      files: FILES,
      cwd: ROOT,
      configFile: join(ROOT, "stylelint.config.js"),
      suppressLocation: empty,
    });
    return results;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const results = await lintEverything();
  const actual = countByFileAndRule(results);
  const allowed = JSON.parse(readFileSync(SUPPRESSIONS, "utf8"));

  if (process.argv.includes("--prune")) {
    const pruned = pruneSuppressions(actual, allowed);
    writeFileSync(SUPPRESSIONS, `${JSON.stringify(pruned, null, 2)}\n`);
  }

  const recorded = JSON.parse(readFileSync(SUPPRESSIONS, "utf8"));
  const findings = compareWithSuppressions(actual, recorded);
  const invalid = results.flatMap((result) => result.invalidOptionWarnings);

  return runCheck({
    name: "stylelint",
    findings: [...invalid, ...findings],
    formatFinding: (finding) => {
      if (finding.text) return finding.text;
      const { file, rule } = finding;
      if (finding.actual < finding.allowed) {
        return `${file}: ${rule} records ${finding.allowed}, found ${finding.actual}. Run \`pnpm lint:css --prune\`.`;
      }
      const lines = results
        .find((result) => relative(ROOT, result.source).split(sep).join("/") === file)
        .warnings.filter((warning) => warning.rule === rule)
        .map((warning) => `\n      line ${warning.line}: ${warning.text}`);
      return `${file}: ${rule} allows ${finding.allowed}, found ${finding.actual}${lines.join("")}`;
    },
  });
}

if (process.argv[1] && process.argv[1].endsWith("check-stylelint.mjs")) {
  process.exit(await main());
}
