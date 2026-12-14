#!/usr/bin/env node

/**
 * Architecture fitness test: every static-site headers file
 * (`public/_headers` under each app directory) carries the baseline response headers on its
 * catch-all (`/*`) block. Decision and rejected alternatives:
 * docs/adr/ADR-066-static-sites-ship-a-baseline-of-security-headers.md.
 *
 * Baseline (identifier in parentheses is what the allowlist records):
 *   - Content-Security-Policy, whose value contains `frame-ancestors`
 *   - X-Content-Type-Options
 *   - Referrer-Policy
 *
 * Existing gaps live in `scripts/security-headers-allowlist.json`
 * (`missing-header`, then file, then header name). A gap not in it fails; an
 * entry matching no real gap also fails (stale), so the list only shrinks.
 *
 * Usage: node scripts/check-security-headers.mjs [--root <dir>] [--write-allowlist]
 * Exit code: 0 when every header is present or allowlisted, 1 otherwise
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";
import { applyAllowlist } from "./check-dockerfile-hygiene.mjs";

export { applyAllowlist };

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST_PATH = "scripts/security-headers-allowlist.json";
const RULE = "missing-header";
const CATCH_ALL = "/*";

/** Baseline headers; `valueMustInclude` narrows a header to a required token. */
const BASELINE = [
  { name: "Content-Security-Policy", valueMustInclude: "frame-ancestors" },
  { name: "X-Content-Type-Options" },
  { name: "Referrer-Policy" },
];

/** Header lines (`name: value`, lowercased name) of the catch-all block. */
function catchAllHeaders(text) {
  const headers = [];
  let inCatchAll = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      inCatchAll = line.trim() === CATCH_ALL;
      continue;
    }
    const colon = line.indexOf(":");
    if (inCatchAll && colon !== -1) {
      headers.push({
        name: line.slice(0, colon).trim().toLowerCase(),
        value: line.slice(colon + 1).toLowerCase(),
      });
    }
  }
  return headers;
}

/** Pure check for one headers file's text — returns findings, never logs or exits. */
export function checkHeadersFile(file, text) {
  const present = catchAllHeaders(text);
  return BASELINE.filter(
    ({ name, valueMustInclude }) =>
      !present.some(
        (header) =>
          header.name === name.toLowerCase() &&
          (valueMustInclude === undefined || header.value.includes(valueMustInclude))
      )
  ).map(({ name, valueMustInclude }) => ({
    rule: RULE,
    file,
    identifier: name,
    message: `\`${CATCH_ALL}\` block lacks ${name}${valueMustInclude ? ` with \`${valueMustInclude}\`` : ""}`,
  }));
}

/** Raw findings across every app's `public/_headers` under `root`, before the allowlist. */
function findRawHeaderGaps(root = DEFAULT_ROOT) {
  const appsDir = join(root, "apps");
  if (!existsSync(appsDir)) return [];
  return readdirSync(appsDir)
    .sort()
    .map((app) => `apps/${app}/public/_headers`)
    .filter((file) => existsSync(join(root, file)))
    .flatMap((file) => checkHeadersFile(file, readFileSync(join(root, file), "utf-8")));
}

/** Reads the ratchet allowlist; an absent file means no known gaps. */
function loadAllowlist(root = DEFAULT_ROOT) {
  const path = join(root, ALLOWLIST_PATH);
  if (!existsSync(path)) return {};
  const { _comment, ...rules } = JSON.parse(readFileSync(path, "utf-8"));
  return rules;
}

/** Allowlist document for the current gaps (rule -> file -> header names). */
function buildAllowlist(findings) {
  const byFile = {};
  for (const { file, identifier } of findings) (byFile[file] ??= []).push(identifier);
  return {
    _comment:
      "Ratchet allowlist for scripts/check-security-headers.mjs (ADR-066). Entries only shrink: fix the gap, delete the entry.",
    ...(findings.length > 0 ? { [RULE]: byFile } : {}),
  };
}

function rootFromArgs(argv) {
  const index = argv.indexOf("--root");
  return index === -1 ? DEFAULT_ROOT : argv[index + 1];
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-security-headers.mjs");

if (isMain) {
  const root = rootFromArgs(process.argv);
  const raw = findRawHeaderGaps(root);

  if (process.argv.includes("--write-allowlist")) {
    writeFileSync(join(root, ALLOWLIST_PATH), `${JSON.stringify(buildAllowlist(raw), null, 2)}\n`);
    process.stdout.write(`Wrote ${ALLOWLIST_PATH} with ${raw.length} gaps.\n`);
    process.exit(0);
  }

  const { newViolations, staleEntries } = applyAllowlist(raw, loadAllowlist(root));
  const findings = [
    ...newViolations.map((v) => ({ ...v, kind: "violation" })),
    ...staleEntries.map((s) => ({ ...s, kind: "stale" })),
  ];

  process.exit(
    runCheck({
      name: "Security headers",
      findings,
      formatFinding: (f) =>
        f.kind === "violation"
          ? `${f.file}: [${f.rule}] ${f.message}`
          : `${f.file}: [${f.rule}] allowlist entry "${f.identifier}" no longer matches a real gap — remove it`,
      passMessage: "PASS: Every static-site headers file carries the baseline or is allowlisted.",
      failMessage:
        "FAIL: Security headers check found issues.\n" +
        "Add the header, or if the gap is pre-existing debt, add it to\n" +
        `${ALLOWLIST_PATH} (per file and header) and file a burn-down issue.\n` +
        "A stale allowlist entry means the gap is already fixed — delete the entry.",
    })
  );
}
