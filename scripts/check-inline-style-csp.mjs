#!/usr/bin/env node

/**
 * Guard for #15758: style-src no longer allows 'unsafe-inline'.
 *
 * A <style> element needs the per-request nonce (HTMLRewriter / injectNonceIntoHtml).
 * A style="" attribute cannot carry a nonce. React style={{}} props are applied
 * through CSSOM, which CSP allows, so they are not flagged here.
 *
 * Usage: node scripts/check-inline-style-csp.mjs
 * Exit code: 0 when every scanned surface is clean, 1 otherwise.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const STYLE_ATTR = /\sstyle\s*=\s*["']/;
const STYLE_TAG = /<style\b([^>]*)>/gi;

/** HTML shells the worker serves, plus the factory-floor page. */
export function htmlSurfaces(root) {
  const files = [];
  const appsDir = join(root, "apps");
  if (existsSync(appsDir)) {
    for (const entry of readdirSync(appsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const index = join(appsDir, entry.name, "index.html");
      if (existsSync(index)) files.push(index);
    }
  }
  const assembly = join(root, "docs/assembly-line/index.html");
  if (existsSync(assembly)) files.push(assembly);
  return files;
}

function walk(dir, acc, match) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "coverage") continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) walk(path, acc, match);
    else if (match(name)) acc.push(path);
  }
}

/** React/source files that could emit a <style> element. */
export function sourceSurfaces(root) {
  const files = [];
  walk(join(root, "apps"), files, (name) => /\.(tsx|jsx|html)$/.test(name));
  walk(join(root, "packages/rialto/src"), files, (name) => /\.(tsx|jsx)$/.test(name));
  const errorPage = join(root, "infrastructure/worker/error-page.js");
  if (existsSync(errorPage)) files.push(errorPage);
  return files;
}

export function findStyleAttributes(html) {
  return STYLE_ATTR.test(html);
}

/**
 * A <style> opening tag is allowed when it already carries a nonce, or when
 * the source interpolates one (`nonce="${nonce}"` / `nonce={nonce}`).
 */
export function findUnnoncedStyleTags(source) {
  const hits = [];
  for (const match of source.matchAll(STYLE_TAG)) {
    const attrs = match[1] ?? "";
    if (/\bnonce\s*=/.test(attrs) || /nonceAttr|\$\{nonce/.test(attrs)) continue;
    hits.push(match[0]);
  }
  return hits;
}

export function auditInlineStyles(root = DEFAULT_ROOT) {
  const findings = [];

  for (const file of htmlSurfaces(root)) {
    const html = readFileSync(file, "utf8");
    const rel = relative(root, file);
    if (findStyleAttributes(html)) {
      findings.push(`${rel}: style="" attribute (CSP style-src-attr; use a class)`);
    }
    for (const tag of findUnnoncedStyleTags(html)) {
      // The factory-floor page is served by GitHub Pages, which sets no CSP.
      // Its <style> block stays; attributes were moved to classes.
      if (rel === "docs/assembly-line/index.html") continue;
      findings.push(`${rel}: ${tag} has no nonce`);
    }
  }

  for (const file of sourceSurfaces(root)) {
    const source = readFileSync(file, "utf8");
    const rel = relative(root, file);
    if (rel.endsWith("index.html") || rel === "docs/assembly-line/index.html") continue;
    for (const tag of findUnnoncedStyleTags(source)) {
      findings.push(`${rel}: ${tag} has no nonce helper`);
    }
  }

  const csp = readFileSync(join(root, "infrastructure/worker/csp.js"), "utf8");
  if (
    /"style-src":\s*"[^"]*'unsafe-inline'/.test(csp) ||
    /style-src[^;\n]*'unsafe-inline'/.test(csp)
  ) {
    findings.push("infrastructure/worker/csp.js: style-src still contains 'unsafe-inline'");
  }

  return findings;
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-inline-style-csp.mjs");
if (isMain) {
  process.exit(
    runCheck({
      name: "Inline style CSP",
      findings: auditInlineStyles(),
      formatFinding: (finding) => finding,
      passMessage: "PASS: No un-nonced <style> tags or style attributes on CSP-served HTML.",
    })
  );
}
