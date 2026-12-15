/**
 * scripts/e2e-flaky-specs.mjs
 *
 * Reads the Playwright JSON reporter output and prints a markdown table of
 * flaky specs (final status `passed` but needed a retry; Playwright marks them
 * `flaky`). Meant to be appended to $GITHUB_STEP_SUMMARY. Never fails: a
 * missing or unreadable report prints the empty-state line and exits 0.
 *
 * Usage: node scripts/e2e-flaky-specs.mjs <path-to-playwright-results.json>
 */
import fs from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * @param {unknown} report Parsed Playwright JSON report
 * @returns {{file: string, line: number, title: string, project: string}[]}
 */
export function findFlakySpecs(report) {
  const found = [];
  const walk = (suite) => {
    if (!suite || typeof suite !== "object") return;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        if (t.status === "flaky") {
          found.push({
            file: spec.file,
            line: spec.line,
            title: spec.title,
            project: t.projectName,
          });
        }
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report?.suites ?? []) walk(suite);
  return found;
}

const cell = (s) =>
  String(s ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|");

/** @param {ReturnType<typeof findFlakySpecs>} flaky */
export function renderFlakyTable(flaky) {
  const lines = ["## Flaky E2E specs (passed only on retry)", ""];
  if (flaky.length === 0) {
    lines.push("No flaky specs in this run.");
  } else {
    lines.push("| Spec | Line | Title | Project |", "|------|------|-------|---------|");
    for (const f of flaky) {
      lines.push(`| ${cell(f.file)} | ${cell(f.line)} | ${cell(f.title)} | ${cell(f.project)} |`);
    }
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let flaky = [];
  try {
    flaky = findFlakySpecs(JSON.parse(fs.readFileSync(process.argv[2], "utf8")));
  } catch (err) {
    // Missing/corrupt report: report nothing, never fail the job.
    process.stderr.write(`e2e-flaky-specs: ${err.message}\n`);
  }
  process.stdout.write(renderFlakyTable(flaky));
}
