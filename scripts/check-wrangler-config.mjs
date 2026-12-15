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
const STRING_LITERAL = /"""([\s\S]*?)"""|'''([\s\S]*?)'''|"((?:[^"\\\n]|\\.)*)"|'([^'\n]*)'/g;
const TRIPLE_QUOTES = ['"""', "'''"];
const VARS_SECTION = /(^|\.)vars$/;
const VARS_ASSIGNMENT = /^\s*vars\s*=\s*([\s\S]*)$/;
const VARS_DOTTED = /^\s*vars\.([A-Za-z0-9_-]+|"[^"]*"|'[^']*')\s*=\s*([\s\S]*)$/;
const KEY_VALUE = /^\s*([A-Za-z0-9_-]+|"[^"]*"|'[^']*')\s*=\s*([\s\S]*)$/;

/**
 * Drops `#` comments outside quoted strings. Returns the stripped text and the
 * quote still open at its end (non-null only for an unterminated multi-line
 * string, so the caller can keep joining physical lines).
 */
function scanLine(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (text.startsWith(quote, i)) {
        i += quote.length - 1;
        quote = null;
      }
    } else if (TRIPLE_QUOTES.some((t) => text.startsWith(t, i))) {
      quote = text.slice(i, i + 3);
      i += 2;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#") return { stripped: text.slice(0, i), open: null };
  }
  return { stripped: text, open: quote && quote.length === 3 ? quote : null };
}

/** Every quoted string in `text`, in order. */
function stringsIn(text) {
  return [...text.matchAll(STRING_LITERAL)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
}

const unquoteKey = (key) => key.replace(/^["']|["']$/g, "");

/** Vars carried by the right-hand side of one `vars`-related assignment. */
function varsFromValue(key, rhs) {
  return stringsIn(rhs).map((value) => ({ key, value }));
}

/** Splits `text` on commas that sit outside quotes, arrays and tables. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (text.startsWith(quote, i)) {
        i += quote.length - 1;
        quote = null;
      }
    } else if (TRIPLE_QUOTES.some((t) => text.startsWith(t, i))) {
      quote = text.slice(i, i + 3);
      i += 2;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

// Booleans, inf/nan, and numbers or dates (anything starting with a digit).
const BARE_SCALAR = /^(?:true|false|[+-]?(?:inf|nan)|[+-]?\d[\w.:+-]*)$/;
const WHOLE_STRING = new RegExp(`^(?:${STRING_LITERAL.source})$`);

/** True when `value` is a string, number/boolean/date, array or inline table of the same. */
function isKnownValue(value) {
  if (WHOLE_STRING.test(value) || BARE_SCALAR.test(value)) return true;
  const array = /^\[([\s\S]*)\]$/.exec(value);
  if (array) return splitTopLevel(array[1]).every(isKnownValue);
  const table = /^\{([\s\S]*)\}$/.exec(value);
  return table ? splitTopLevel(table[1]).every(isKnownEntry) : false;
}

function isKnownEntry(entry) {
  const match = KEY_VALUE.exec(entry);
  return match !== null && isKnownValue(match[2].trim());
}

/**
 * Reads an inline table (`{ A = "x", B = ["y"] }`). Every quoted string in an
 * entry, including those in arrays and nested tables, is attributed to that
 * entry's key. `ok` is false when the text is not a closed single-line table
 * or an entry has a value shape we do not recognise, so the caller reports it.
 */
function inlineTableVars(rhs) {
  const body = /^\s*\{([\s\S]*)\}\s*$/.exec(rhs)?.[1];
  if (body === undefined) return { vars: [], ok: false };
  const entries = splitTopLevel(body);
  const vars = entries.flatMap((entry) => {
    const match = KEY_VALUE.exec(entry);
    return match ? varsFromValue(unquoteKey(match[1]), match[2]) : [];
  });
  return { vars, ok: entries.every(isKnownEntry) };
}

/** Joins physical lines so a multi-line string is one logical line; comments stripped. */
function logicalLines(content) {
  const lines = [];
  let pending = null;
  for (const raw of content.split(/\r?\n/)) {
    const text = pending === null ? raw : `${pending}\n${raw}`;
    const { stripped, open } = scanLine(text);
    if (open) pending = text;
    else {
      pending = null;
      lines.push(stripped);
    }
  }
  return { lines, unterminated: pending !== null };
}

/** Handles one line inside a `[vars]`-like section or a `vars` key anywhere. */
function readVarsLine(line, section, vars, unparsable) {
  if (section !== null && VARS_SECTION.test(section)) {
    const entry = KEY_VALUE.exec(line);
    if (entry) vars.push(...varsFromValue(unquoteKey(entry[1]), entry[2]));
    return;
  }
  const dotted = VARS_DOTTED.exec(line);
  if (dotted) {
    vars.push(...varsFromValue(unquoteKey(dotted[1]), dotted[2]));
    return;
  }
  const assignment = VARS_ASSIGNMENT.exec(line);
  if (!assignment) return;
  const inline = inlineTableVars(assignment[1]);
  vars.push(...inline.vars);
  if (!inline.ok) unparsable.push(`vars assignment in ${section ?? "top level"}`);
}

/**
 * Reads the keys this check cares about. `compatibilityFlags` is sorted so
 * order differences never read as drift. `unparsable` lists constructs that
 * could hide a secret and were not understood, so the check fails closed.
 */
export function parseWranglerConfig(content) {
  const topLevel = [];
  const vars = [];
  const unparsable = [];
  const { lines, unterminated } = logicalLines(content);
  if (unterminated) unparsable.push("unterminated multi-line string");
  let section = null;
  for (const line of lines) {
    const header = SECTION_HEADER.exec(line);
    if (header) {
      section = header[1];
      continue;
    }
    if (section === null) topLevel.push(line);
    readVarsLine(line, section, vars, unparsable);
  }
  const top = topLevel.join("\n");
  const compatibilityDate = /^\s*compatibility_date\s*=\s*"([^"]*)"/m.exec(top)?.[1] ?? null;
  const flagsMatch = /^\s*compatibility_flags\s*=\s*\[([^\]]*)\]/m.exec(top);
  const compatibilityFlags = flagsMatch ? stringsIn(flagsMatch[1]).sort() : [];
  return { compatibilityDate, compatibilityFlags, vars, unparsable };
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
  const unparsable = parsed.unparsable.map((what) => ({
    rule: "unparsable-vars",
    file,
    identifier: what,
    message: `${file}: cannot parse ${what}; vars were not scanned for secrets`,
  }));
  return unparsable.concat(
    parsed.vars.flatMap(({ key, value }) => {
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
    })
  );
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
