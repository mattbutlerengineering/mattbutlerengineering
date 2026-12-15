#!/usr/bin/env node

/**
 * Architecture fitness test: `docs/adr/README.md` and the `docs/adr/ADR-NNN-*.md`
 * files agree. Decision: docs/adr/ADR-064-workflow-hygiene-is-a-ratcheted-repo-audit-check.md
 * (ratchet pattern; "enforced by" line).
 *
 * Rules:
 *   - missing-row: an ADR file has no row in the README index.
 *   - missing-file: an index row links to a file that does not exist.
 *   - duplicate-number: two ADR files share a number.
 *   - invalid-status: a row's status is not `active`, `proposed`, `provisional`,
 *     `deprecated`, `superseded (by ADR-NNN)` or `amended (by ADR-NNN[, ...])`.
 *   - superseded-target-missing: a `(by ADR-NNN)` status names an ADR with no file.
 *
 * `check-adr` (tools/cli) validates ADR content against code; it does not read
 * the README index, so none of these rules duplicate it.
 *
 * Existing gaps live in `scripts/adr-index-allowlist.json` (rule, then file,
 * then identifier). Ratchet: a gap not listed fails; a listed entry that no
 * longer matches a real gap also fails, so the list only shrinks.
 *
 * Usage: node scripts/check-adr-index.mjs
 * Exit code: 0 when every rule passes or is allowlisted, 1 otherwise
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyAllowlist } from "./check-dockerfile-hygiene.mjs";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ADR_DIR = "docs/adr";
const README_FILE = `${ADR_DIR}/README.md`;
const ALLOWLIST_PATH = "scripts/adr-index-allowlist.json";

const ADR_FILE = /^ADR-(\d+)-.+\.md$/;
const INDEX_ROW = /^\|\s*\[ADR-\d+\]\(([^)]+)\)\s*\|[^|]*\|\s*([^|]*?)\s*\|/;
// The README's real set (confirmed against the index): plain statuses, plus
// `superseded (by ADR-N)` and `amended (by ADR-N[, ADR-M])`.
const BY_STATUS = /^(superseded|amended) \(by (ADR-\d+(?:, ADR-\d+)*)\)$/;
const PLAIN_STATUSES = new Set(["active", "proposed", "provisional", "deprecated"]);
const STATUS_HINT =
  "active, proposed, provisional, deprecated, superseded (by ADR-NNN) or amended (by ADR-NNN)";

const numberOf = (file) => ADR_FILE.exec(file)?.[1];

/** Pure check over ADR file names (basename) and README text. */
export function checkAdrIndex({ files, readme }) {
  const adrFiles = files.filter((file) => ADR_FILE.test(file));
  const rows = readme
    .split("\n")
    .map((line) => INDEX_ROW.exec(line))
    .filter(Boolean)
    .map(([, link, status]) => ({ file: link, status }));
  const rowFiles = new Set(rows.map((r) => r.file));
  const present = new Set(adrFiles);
  const numbers = new Set(adrFiles.map(numberOf).map(Number));
  const findings = [];

  for (const file of adrFiles) {
    if (!rowFiles.has(file)) {
      findings.push({
        rule: "missing-row",
        file: `${ADR_DIR}/${file}`,
        identifier: file,
        message: `${file} has no row in ${README_FILE}`,
      });
    }
  }

  const byNumber = Map.groupBy(adrFiles, numberOf);
  for (const [number, group] of byNumber) {
    if (group.length > 1) {
      findings.push({
        rule: "duplicate-number",
        file: README_FILE,
        identifier: `ADR-${number}`,
        message: `ADR-${number} is used by ${group.join(", ")}`,
      });
    }
  }

  for (const { file, status } of rows) {
    if (!present.has(file)) {
      findings.push({
        rule: "missing-file",
        file: README_FILE,
        identifier: file,
        message: `index row links to ${file}, which does not exist`,
      });
      continue;
    }
    const byClause = BY_STATUS.exec(status);
    if (byClause) {
      for (const [, target] of byClause[2].matchAll(/ADR-(\d+)/g)) {
        if (numbers.has(Number(target))) continue;
        findings.push({
          rule: "superseded-target-missing",
          file: README_FILE,
          identifier: file,
          message: `${file} is ${byClause[1]} by ADR-${target}, which has no file`,
        });
      }
    } else if (!PLAIN_STATUSES.has(status)) {
      findings.push({
        rule: "invalid-status",
        file: README_FILE,
        identifier: file,
        message: `${file} has status "${status}"; expected ${STATUS_HINT}`,
      });
    }
  }

  return findings;
}

function loadAllowlist(root) {
  const path = join(root, ALLOWLIST_PATH);
  if (!existsSync(path)) return {};
  const { _comment, ...rules } = JSON.parse(readFileSync(path, "utf-8"));
  return rules;
}

/** Real-tree findings filtered through the real allowlist. */
export function findAdrIndexGaps(root = DEFAULT_ROOT) {
  const findings = checkAdrIndex({
    files: readdirSync(join(root, ADR_DIR)),
    readme: readFileSync(join(root, README_FILE), "utf-8"),
  });
  return applyAllowlist(findings, loadAllowlist(root));
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-adr-index.mjs");

if (isMain) {
  const { newViolations, staleEntries } = findAdrIndexGaps();
  const findings = [
    ...newViolations.map((v) => ({ ...v, kind: "violation" })),
    ...staleEntries.map((s) => ({ ...s, kind: "stale" })),
  ];

  process.exit(
    runCheck({
      name: "ADR index",
      findings,
      formatFinding: (f) =>
        f.kind === "violation"
          ? `${f.file}: [${f.rule}] ${f.message}`
          : `${f.file}: [${f.rule}] allowlist entry "${f.identifier}" no longer matches a real gap — remove it`,
      passMessage: "PASS: docs/adr/README.md and the ADR files agree, or gaps are allowlisted.",
      failMessage:
        "FAIL: ADR index check found issues.\n" +
        `Fix the README row or ADR file, or if the gap is pre-existing debt, add it to ${ALLOWLIST_PATH}.\n` +
        "A stale allowlist entry means the gap is already fixed — delete the entry.",
    })
  );
}
