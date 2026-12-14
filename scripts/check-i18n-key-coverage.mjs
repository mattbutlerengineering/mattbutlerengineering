#!/usr/bin/env node

/**
 * Fails when a `t("...")` key used in apps/hospitality/src is missing from the
 * en-US catalog, or when es-MX / fr-CA lack a key en-US has.
 *
 * Complements check-i18n-catalogs.mjs (placeholder and plural-form parity):
 * this one also reads the SOURCE, so a component using keys nobody added to a
 * catalog is caught (2026-12-13: `showcase.tour.*` only failed typecheck).
 * en-GB is `{}` by design (falls back to en-US) and is not checked.
 *
 * Existing gaps live in a ratchet allowlist, `{ "<file>": ["<key>", ...] }`
 * (file = the using source file, or the catalog lacking the key). A gap not in
 * the allowlist fails; an allowlist entry that is no longer a gap also fails,
 * so entries only shrink. `--update` regenerates the file from current gaps and
 * is the only way entries are added.
 *
 * Dynamic keys (`t(variable)`, `t(`a.${b}`)`) cannot be checked and are counted
 * as `no check: dynamic`.
 *
 * Usage: node scripts/check-i18n-key-coverage.mjs [--root <dir>] [--allowlist <file>] [--update]
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_ALLOWLIST = join(
  dirname(fileURLToPath(import.meta.url)),
  "i18n-key-coverage-allowlist.json"
);

const SRC_DIR = "apps/hospitality/src";
const CATALOG_DIR = `${SRC_DIR}/i18n/catalogs`;
const BASE_TAG = "en-US";
const REQUIRED_TAGS = ["es-MX", "fr-CA"];
const PLURAL_SUFFIX_RE = /(_ordinal)?_(zero|one|two|few|many|other)$/;
const SOURCE_FILE_RE = /\.(ts|tsx)$/;
const SKIP_FILE_RE = /\.(test|spec|typecheck|stories)\.(ts|tsx)$|\.d\.ts$/;

// `t(` not preceded by a word char; the first argument decides static vs dynamic.
const T_CALL_RE = /(?<![\w$])t\(\s*(?:(["'`])((?:\\.|(?!\1)[^\\\n])*)\1|([^\s)"'`]))/g;

/** @param {string} source */
export function extractTranslationKeys(source) {
  const keys = new Set();
  let dynamicCount = 0;
  for (const match of source.matchAll(T_CALL_RE)) {
    const [, quote, literal] = match;
    if (!quote) {
      dynamicCount += 1;
    } else if (quote === "`" && literal.includes("${")) {
      dynamicCount += 1;
    } else if (literal.length > 0) {
      keys.add(literal);
    }
  }
  return { keys, dynamicCount };
}

function flatten(obj, prefix = "") {
  const out = new Set();
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      for (const child of flatten(v, key)) out.add(child);
    } else {
      out.add(key);
    }
  }
  return out;
}

/** Plural forms collapse to their stem; locales differ in which forms they need. */
const stem = (key) => key.replace(PLURAL_SUFFIX_RE, "");

function readCatalog(root, tag) {
  const path = join(root, CATALOG_DIR, `${tag}.json`);
  if (!existsSync(path)) return new Set();
  return new Set([...flatten(JSON.parse(readFileSync(path, "utf-8")))].map(stem));
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") yield* walk(path);
    } else if (SOURCE_FILE_RE.test(entry.name) && !SKIP_FILE_RE.test(entry.name)) {
      yield path;
    }
  }
}

/**
 * @param {string} root
 * @returns {{ gaps: { file: string, key: string }[], dynamicCount: number }}
 */
export function findKeyCoverageGaps(root = DEFAULT_ROOT) {
  const base = readCatalog(root, BASE_TAG);
  const gaps = [];
  let dynamicCount = 0;

  const srcDir = join(root, SRC_DIR);
  const sources = existsSync(srcDir) ? [...walk(srcDir)].sort() : [];
  for (const path of sources) {
    const { keys, dynamicCount: dynamic } = extractTranslationKeys(readFileSync(path, "utf-8"));
    dynamicCount += dynamic;
    const file = relative(root, path).split("\\").join("/");
    for (const key of [...keys].sort()) {
      if (!base.has(stem(key))) gaps.push({ file, key });
    }
  }

  for (const tag of REQUIRED_TAGS) {
    const locale = readCatalog(root, tag);
    for (const key of [...base].sort()) {
      if (!locale.has(key)) gaps.push({ file: `${CATALOG_DIR}/${tag}.json`, key });
    }
  }
  return { gaps, dynamicCount };
}

/**
 * @param {{ file: string, key: string }[]} gaps
 * @param {Record<string, string[]>} allowlist
 */
export function compareToAllowlist(gaps, allowlist) {
  const allowed = new Set(
    Object.entries(allowlist).flatMap(([f, ks]) => ks.map((k) => `${f}\0${k}`))
  );
  const current = new Set(gaps.map((g) => `${g.file}\0${g.key}`));
  const fresh = gaps.filter((g) => !allowed.has(`${g.file}\0${g.key}`));
  const stale = [...allowed]
    .filter((id) => !current.has(id))
    .map((id) => {
      const [file, key] = id.split("\0");
      return { file, key };
    });
  return { fresh, stale };
}

function toAllowlist(gaps) {
  const out = {};
  for (const { file, key } of gaps) out[file] = [...(out[file] ?? []), key];
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

const out = (line) => process.stdout.write(`${line}\n`);

function countByFile(items) {
  const counts = new Map();
  for (const { file } of items) counts.set(file, (counts.get(file) ?? 0) + 1);
  return counts;
}

function report(label, items) {
  out(`${label} (${items.length}):`);
  for (const [file, count] of countByFile(items)) {
    out(`  ${file}: ${count}`);
    for (const { key } of items.filter((i) => i.file === file)) out(`    ${key}`);
  }
}

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
}

function main(args) {
  const root = argValue(args, "--root") ?? DEFAULT_ROOT;
  const allowlistPath = argValue(args, "--allowlist") ?? DEFAULT_ALLOWLIST;
  const { gaps, dynamicCount } = findKeyCoverageGaps(root);

  if (args.includes("--update")) {
    writeFileSync(allowlistPath, `${JSON.stringify(toAllowlist(gaps), null, 2)}\n`);
    out(`Wrote ${gaps.length} allowlist entries to ${allowlistPath}`);
    return 0;
  }

  const allowlist = existsSync(allowlistPath)
    ? JSON.parse(readFileSync(allowlistPath, "utf-8"))
    : {};
  const { fresh, stale } = compareToAllowlist(gaps, allowlist);
  out(`no check: dynamic (${dynamicCount} t() calls with non-literal keys)`);

  if (fresh.length === 0 && stale.length === 0) {
    out(`PASS: i18n key coverage (${gaps.length} allowlisted gaps)`);
    return 0;
  }
  out("FAIL: i18n key coverage");
  if (fresh.length > 0) {
    report(`${fresh.length} new missing key(s) not in the allowlist`, fresh);
    out("Add the key to the catalogs. Do not allowlist new gaps.");
  }
  if (stale.length > 0) {
    report(`${stale.length} stale allowlist entr(ies) now fixed`, stale);
    out("Shrink the allowlist: node scripts/check-i18n-key-coverage.mjs --update");
  }
  return 1;
}

if (process.argv[1] && process.argv[1].endsWith("check-i18n-key-coverage.mjs")) {
  process.exit(main(process.argv.slice(2)));
}
