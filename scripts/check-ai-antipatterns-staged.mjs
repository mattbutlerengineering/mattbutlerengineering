#!/usr/bin/env node

/**
 * Staged-delta AI antipattern ratchet for `.husky/pre-commit`.
 *
 * Instead of reading and scanning every tracked JS/TS file in the monorepo on
 * every commit (~2,500+ files), compares only the staged files between HEAD and
 * the git index using the exact same scanners exported by
 * `scripts/check-ai-antipatterns.mjs`.
 *
 * Fails if the net staged delta for any pattern is positive (`staged > head`).
 * Falls back to the full repo check (`scripts/check-ai-antipatterns.mjs`) when
 * HEAD does not exist (unborn branch) or git cannot be queried (fail closed).
 * CI still runs the full-repo baseline check as the authoritative backstop.
 */

import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_IGNORE_DIRS } from "./lib/repo-scan.mjs";
import { SCAN_EXTENSIONS, PATTERN_NAMES, scanContents } from "./check-ai-antipatterns.mjs";

function isScannablePath(relPath) {
  if (!relPath || !SCAN_EXTENSIONS.has(path.extname(relPath))) return false;
  const dirs = relPath.split("/").slice(0, -1);
  return !dirs.some((seg) => DEFAULT_IGNORE_DIRS.has(seg));
}

function readGitBlob(root, spec) {
  const res = spawnSync("git", ["show", spec], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return res.status === 0 ? res.stdout : null;
}

function parseStagedEntries(raw) {
  const tokens = raw.split("\0");
  const entries = [];
  for (let i = 0; i < tokens.length;) {
    const status = tokens[i++];
    if (!status) break;
    if (status.startsWith("R")) {
      const oldPath = tokens[i++];
      const newPath = tokens[i++];
      entries.push({ status: "R", oldPath, newPath });
    } else {
      const filePath = tokens[i++];
      entries.push({ status, oldPath: filePath, newPath: filePath });
    }
  }
  return entries;
}

export function evaluateStagedDelta(root) {
  // Confirm HEAD exists (unborn repo cannot diff against HEAD).
  const headCheck = spawnSync("git", ["rev-parse", "--verify", "HEAD"], {
    cwd: root,
    stdio: "ignore",
  });
  if (headCheck.status !== 0) {
    return { fallback: true, regressions: [], scannedFiles: 0 };
  }

  let raw;
  try {
    raw = execFileSync("git", ["diff", "--cached", "--name-status", "--diff-filter=ACMRD", "-z"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return { fallback: true, regressions: [], scannedFiles: 0 };
  }

  const entries = parseStagedEntries(raw);
  const headMap = new Map();
  const stagedMap = new Map();

  for (const entry of entries) {
    const { status, oldPath, newPath } = entry;
    if (status !== "A" && isScannablePath(oldPath)) {
      const content = readGitBlob(root, `HEAD:${oldPath}`);
      if (content !== null) headMap.set(path.join(root, oldPath), content);
    }
    if (status !== "D" && isScannablePath(newPath)) {
      const content = readGitBlob(root, `:${newPath}`);
      if (content !== null) stagedMap.set(path.join(root, newPath), content);
    }
  }

  const scannedFiles = new Set([...headMap.keys(), ...stagedMap.keys()]).size;
  if (scannedFiles === 0) {
    return { fallback: false, regressions: [], scannedFiles: 0 };
  }

  const headCounts = scanContents(headMap);
  const stagedCounts = scanContents(stagedMap);
  const regressions = [];

  for (const pattern of PATTERN_NAMES) {
    const before = headCounts[pattern] ?? 0;
    const after = stagedCounts[pattern] ?? 0;
    if (after > before) {
      regressions.push({ pattern, before, after, delta: after - before });
    }
  }

  return { fallback: false, regressions, scannedFiles };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const result = evaluateStagedDelta(root);

  if (result.fallback) {
    const full = spawnSync(
      process.execPath,
      [path.join(path.dirname(fileURLToPath(import.meta.url)), "check-ai-antipatterns.mjs")],
      { cwd: root, stdio: "inherit" }
    );
    process.exit(full.status ?? 1);
  }

  if (result.regressions.length === 0) {
    process.exit(0);
  }

  console.error(
    `\nREGRESSION (staged delta across ${result.scannedFiles} file(s)): ${result.regressions.length} AI antipattern(s) increased:`
  );
  for (const r of result.regressions) {
    console.error(`  - ${r.pattern}: ${r.before} → ${r.after} (+${r.delta})`);
  }
  process.exit(1);
}
