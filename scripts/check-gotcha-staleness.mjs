#!/usr/bin/env node

/**
 * Report-only staleness sensor for `.claude/rules/gotchas*.md` (#11907).
 * Lifecycle and who decides: docs/gotchas-lifecycle.md.
 *
 * Flags two mechanical candidates per entry:
 *   - missing-path    a backticked file path the entry cites is no longer tracked
 *   - pinned-by-test  the entry says "pinned" and cites an existing test file, so the
 *                     gotchas.md header says to shrink it to "pinned by `<test>`" or drop it
 * It never edits or deletes anything and always exits 0: a human reviews every candidate.
 *
 * Usage: node scripts/check-gotcha-staleness.mjs [repo-root]
 */

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RULES_GLOB = ".claude/rules/gotchas*.md";
const PATH_EXT = /\.(?:mjs|cjs|js|ts|tsx|json|md|ya?ml|sh|sql|prisma)$/;
const TEST_REF = /\.test\.(?:mjs|js|ts|tsx)$|\/__tests__\//;

/** Top-level bullets; indented and blank lines continue the entry. */
export function extractEntries(text, file) {
  const entries = [];
  let current = null;
  text.split("\n").forEach((raw, i) => {
    if (raw.startsWith("- ")) {
      current = { file, line: i + 1, text: raw };
      entries.push(current);
    } else if (current && (raw.trim() === "" || /^\s/.test(raw))) {
      current.text += `\n${raw}`;
    } else {
      current = null;
    }
  });
  return entries;
}

/** Backticked tokens that look like concrete repo file paths (no globs or placeholders). */
export function extractPathRefs(text) {
  const refs = new Set();
  for (const [, token] of text.matchAll(/`([^`\n]+)`/g)) {
    const ref = token.replace(/(?::\d+)?(?:#.*)?$/, "");
    if (/[\s*<>{}()~]/.test(ref) || ref.startsWith("/") || ref.includes("://")) continue;
    // A bare extension (`.tsx`) names a file type, not a file.
    if (PATH_EXT.test(ref) && !/^\.\w+$/.test(ref)) refs.add(ref);
  }
  return [...refs];
}

// A cited path exists when tracked, a tracked directory, or a path-boundary suffix of a tracked
// file. A bare name matches any same-named file (ambiguous by nature; entries cite `ci.yml` for .github/workflows).
const exists = (ref, tracked, names, dirs) => {
  if (tracked.has(ref) || dirs.has(ref)) return true;
  if (ref.includes("/")) return [...tracked].some((p) => p.endsWith(`/${ref}`));
  return names.has(ref);
};

/** Pure: `tracked` is the set of git-tracked paths. */
export function findStaleCandidates(entries, tracked) {
  const names = new Set([...tracked].map((p) => basename(p)));
  const dirs = new Set(
    [...tracked].flatMap((p) =>
      p
        .split("/")
        .slice(0, -1)
        .map((_, i, a) => a.slice(0, i + 1).join("/"))
    )
  );
  const findings = [];
  for (const { file, line, text } of entries) {
    const refs = extractPathRefs(text);
    const has = (r) => exists(r, tracked, names, dirs);
    for (const ref of refs) {
      if (!has(ref)) findings.push({ kind: "missing-path", file, line, ref });
    }
    if (/pinned/i.test(text)) {
      const test = refs.find((r) => TEST_REF.test(r) && has(r));
      if (test) findings.push({ kind: "pinned-by-test", file, line, ref: test });
    }
  }
  return findings;
}

export function formatReport(findings) {
  if (findings.length === 0) return "No stale candidates found (report only; nothing was changed).";
  const lines = findings.map((f) => `  ${f.file}:${f.line} [${f.kind}] ${f.ref}`);
  return [
    `${findings.length} stale candidate(s) (report only; nothing was changed, a human decides):`,
    ...lines,
  ].join("\n");
}

export function collectFindings(root = DEFAULT_ROOT) {
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
  const tracked = new Set(git("ls-files", "-z"));
  const files = git("ls-files", "-z", "--", RULES_GLOB);
  const entries = files.flatMap((rel) =>
    extractEntries(readFileSync(join(root, rel), "utf8"), rel)
  );
  return findStaleCandidates(entries, tracked);
}

if (process.argv[1] && process.argv[1].endsWith("check-gotcha-staleness.mjs")) {
  process.stdout.write(`${formatReport(collectFindings(process.argv[2] ?? DEFAULT_ROOT))}\n`);
}
