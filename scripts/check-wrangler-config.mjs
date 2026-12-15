#!/usr/bin/env node

/**
 * Architecture fitness test: every tracked Worker `wrangler*.toml` follows
 * three config-hygiene rules. Extends
 * docs/adr/ADR-063-dockerfile-hygiene-is-a-ratcheted-repo-audit-check.md.
 *
 * Rules:
 *   - compat-date-stale: `compatibility_date` is missing or older than 12
 *     months. A Worker pinned to an old date runs on old runtime semantics.
 *   - canary-parity: a `wrangler.canary.toml` must carry the same
 *     `compatibility_date` and `compatibility_flags` as its `wrangler.toml`
 *     sibling, or the canary does not exercise what production runs.
 *   - literal-secret: a `[vars]` value matches a secret signature from
 *     `scripts/secret-scan.mjs`. Secrets go through `wrangler secret put`.
 *     Findings name the key, never the value.
 *
 * Scope: `apps/*\/wrangler*.toml` and `infrastructure/worker/wrangler.toml`,
 * except `apps/gen` (its Worker settings are Pulumi-managed).
 *
 * No TOML parser is a direct dependency, so the three keys are read with
 * regexes (no new dependency).
 *
 * Existing gaps live in `infrastructure/wrangler-config-allowlist.json` (per
 * rule, then file, then identifier). Same ratchet as the Dockerfile check: a
 * gap not in it fails, and an entry that no longer matches a gap also fails.
 *
 * Usage: node scripts/check-wrangler-config.mjs
 * Exit code: 0 when every rule passes or is allowlisted, 1 otherwise
 */

import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";
import { applyAllowlist } from "./check-dockerfile-hygiene.mjs";
import { scanForSecrets } from "./secret-scan.mjs";

export { applyAllowlist };

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST_PATH = "infrastructure/wrangler-config-allowlist.json";
const MAX_AGE_MONTHS = 12;

const CANARY_FILE = /(^|\/)wrangler\.canary\.toml$/;
const SECTION_HEADER = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*$/;
const STRING_LITERAL = /"((?:[^"\\]|\\.)*)"|'([^']*)'/g;

/** Drops full-line and trailing `#` comments that sit outside a quoted string. */
function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#") return line.slice(0, i);
  }
  return line;
}

/** Every quoted string in `text`, in order. */
function stringsIn(text) {
  return [...text.matchAll(STRING_LITERAL)].map((m) => m[1] ?? m[2]);
}

/**
 * Reads the three keys this check cares about. `compatibilityFlags` is sorted
 * so order differences never read as drift.
 */
export function parseWranglerConfig(content) {
  const topLevel = [];
  const vars = [];
  let section = null;
  for (const raw of content.split("\n")) {
    const line = stripComment(raw);
    const header = SECTION_HEADER.exec(line);
    if (header) {
      section = header[1];
      continue;
    }
    if (section === null) topLevel.push(line);
    else if (/(^|\.)vars$/.test(section)) {
      const entry = /^\s*([A-Za-z0-9_"'-]+)\s*=\s*(.*)$/.exec(line);
      const [value] = entry ? stringsIn(entry[2]) : [];
      if (entry && value !== undefined) vars.push({ key: entry[1].replace(/["']/g, ""), value });
    }
  }
  const top = topLevel.join("\n");
  const compatibilityDate = /^\s*compatibility_date\s*=\s*"([^"]*)"/m.exec(top)?.[1] ?? null;
  const flagsMatch = /^\s*compatibility_flags\s*=\s*\[([^\]]*)\]/m.exec(top);
  const compatibilityFlags = flagsMatch ? stringsIn(flagsMatch[1]).sort() : [];
  return { compatibilityDate, compatibilityFlags, vars };
}

/** ISO date `MAX_AGE_MONTHS` before `now`; a date earlier than this is stale. */
function staleCutoff(now) {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - MAX_AGE_MONTHS);
  return cutoff.toISOString().slice(0, 10);
}

function checkCompatDate(file, parsed, now) {
  const date = parsed.compatibilityDate;
  const identifier = "compatibility_date";
  if (date === null) {
    return [
      { rule: "compat-date-stale", file, identifier, message: `${file}: ${identifier} is missing` },
    ];
  }
  if (date < staleCutoff(now)) {
    return [
      {
        rule: "compat-date-stale",
        file,
        identifier,
        message: `${file}: ${identifier} "${date}" is older than ${MAX_AGE_MONTHS} months`,
      },
    ];
  }
  return [];
}

function checkCanaryParity(file, parsed, parsedByFile) {
  if (!CANARY_FILE.test(file)) return [];
  const siblingFile = file.replace(CANARY_FILE, "$1wrangler.toml");
  const sibling = parsedByFile.get(siblingFile);
  if (!sibling) {
    return [
      {
        rule: "canary-parity",
        file,
        identifier: "wrangler.toml",
        message: `${file}: production sibling ${siblingFile} not found`,
      },
    ];
  }
  const findings = [];
  if (parsed.compatibilityDate !== sibling.compatibilityDate) {
    findings.push({
      rule: "canary-parity",
      file,
      identifier: "compatibility_date",
      message: `${file}: compatibility_date "${parsed.compatibilityDate}" differs from ${siblingFile} "${sibling.compatibilityDate}"`,
    });
  }
  if (parsed.compatibilityFlags.join(",") !== sibling.compatibilityFlags.join(",")) {
    findings.push({
      rule: "canary-parity",
      file,
      identifier: "compatibility_flags",
      message: `${file}: compatibility_flags differ from ${siblingFile}`,
    });
  }
  return findings;
}

function checkLiteralSecrets(file, parsed) {
  return parsed.vars.flatMap(({ key, value }) => {
    const { matched, type } = scanForSecrets(value);
    if (!matched) return [];
    return [
      {
        rule: "literal-secret",
        file,
        identifier: key,
        message: `${file}: [vars] ${key} holds a literal ${type}; use \`wrangler secret put\``,
      },
    ];
  });
}

/** Pure check over `{ file, content }` pairs — returns findings, never logs or exits. */
export function checkWranglerConfigs(files, now = new Date()) {
  const parsedByFile = new Map(
    files.map(({ file, content }) => [file, parseWranglerConfig(content)])
  );
  return files.flatMap(({ file }) => {
    const parsed = parsedByFile.get(file);
    return [
      ...checkCompatDate(file, parsed, now),
      ...checkCanaryParity(file, parsed, parsedByFile),
      ...checkLiteralSecrets(file, parsed),
    ];
  });
}

/** Tracked wrangler configs in scope, relative to `root`. */
function listWranglerConfigs(root) {
  const output = execFileSync(
    "git",
    ["ls-files", "apps/*/wrangler*.toml", "infrastructure/worker/wrangler.toml"],
    { cwd: root, encoding: "utf-8" }
  );
  return output
    .split("\n")
    .filter(Boolean)
    .filter((file) => !file.startsWith("apps/gen/"));
}

/** Reads the ratchet allowlist; an absent file means no known gaps. */
function loadAllowlist(root = DEFAULT_ROOT) {
  const path = join(root, ALLOWLIST_PATH);
  if (!existsSync(path)) return {};
  const { _comment, ...rules } = JSON.parse(readFileSync(path, "utf-8"));
  return rules;
}

/** Full pipeline: real tree, real allowlist. */
export function findWranglerConfigGaps(root = DEFAULT_ROOT, now = new Date()) {
  const files = listWranglerConfigs(root).map((file) => ({
    file,
    content: readFileSync(join(root, file), "utf-8"),
  }));
  return applyAllowlist(checkWranglerConfigs(files, now), loadAllowlist(root));
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-wrangler-config.mjs");

if (isMain) {
  const { newViolations, staleEntries } = findWranglerConfigGaps();

  const findings = [
    ...newViolations.map((v) => ({ ...v, kind: "violation" })),
    ...staleEntries.map((s) => ({ ...s, kind: "stale" })),
  ];

  process.exit(
    runCheck({
      name: "Wrangler config",
      findings,
      formatFinding: (f) =>
        f.kind === "violation"
          ? `[${f.rule}] ${f.message}`
          : `${f.file}: [${f.rule}] allowlist entry "${f.identifier}" no longer matches a real gap — remove it`,
      passMessage: "PASS: Every tracked wrangler config passes hygiene rules or is allowlisted.",
      failMessage:
        "FAIL: Wrangler config check found issues.\n" +
        "Fix the config, or if the gap is pre-existing debt, add it to\n" +
        `${ALLOWLIST_PATH} (per rule and file) and file a burn-down issue.\n` +
        "A stale allowlist entry means the gap is already fixed — delete the entry.",
    })
  );
}
