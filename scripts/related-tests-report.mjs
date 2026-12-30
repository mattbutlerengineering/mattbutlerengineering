#!/usr/bin/env node

/**
 * related-tests-report.mjs: totals of CI's shadow records of related-test selection (#15041).
 * A miss is a failing test the selection would have left out. A flaky test also shows up as
 * one, so read each miss before drawing a conclusion.
 *
 * Usage: node scripts/related-tests-report.mjs <directory of downloaded records>
 *
 * Download the records first:
 *   gh api --paginate "repos/{owner}/{repo}/actions/artifacts?per_page=100&name=related-tests-rest" \
 *     --jq '.artifacts[].workflow_run.id' |
 *     xargs -I{} gh run download {} -p 'related-tests-*' -D related-tests/{}
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function summarizeRecords(records) {
  const packages = new Map();
  const runsWithFailures = new Set();
  const misses = [];
  let unhandledErrors = 0;
  for (const { run, packages: entries } of records) {
    for (const entry of entries) {
      const total = packages.get(entry.package) ?? {
        package: entry.package,
        runs: 0,
        full: 0,
        seconds: 0,
        skippableSeconds: 0,
      };
      total.runs += 1;
      total.full += entry.mode === "full" ? 1 : 0;
      total.seconds += entry.seconds;
      total.skippableSeconds += entry.skippableSeconds;
      unhandledErrors += entry.unhandledErrors ?? 0;
      packages.set(entry.package, total);
      if (entry.failed.length > 0) runsWithFailures.add(run);
      misses.push(...entry.misses.map((file) => ({ run, package: entry.package, file })));
    }
  }
  return {
    runs: new Set(records.map(({ run }) => run)).size,
    runsWithFailures: runsWithFailures.size,
    misses,
    unhandledErrors,
    packages: [...packages.values()].sort((a, b) => a.package.localeCompare(b.package)),
  };
}

export function formatReport({ runs, runsWithFailures, misses, unhandledErrors, packages }) {
  return [
    `${runs} runs, ${runsWithFailures} with failing tests, ${misses.length} missed failure${misses.length === 1 ? "" : "s"}`,
    ...misses.map(({ run, package: name, file }) => `  run ${run}: ${name} ${file}`),
    `${unhandledErrors} errors not tied to a test file, so not judged`,
    "",
    ...packages.map(
      (total) =>
        `${total.package}: ${total.runs} runs, ${total.full} in full, could skip ${Math.round(total.skippableSeconds)} of ${Math.round(total.seconds)} s`
    ),
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [directory] = process.argv.slice(2);
  if (!directory) throw new Error("Usage: related-tests-report.mjs <directory of records>");
  const records = readdirSync(directory, { recursive: true })
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(directory, name), "utf8")));
  process.stdout.write(`${formatReport(summarizeRecords(records))}\n`);
}
