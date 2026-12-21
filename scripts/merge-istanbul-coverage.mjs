#!/usr/bin/env node
/**
 * Merges multiple Istanbul `coverage-final.json` reports (e.g. from Vitest
 * `--shard=1/N .. N/N` runs) into a single `coverage-final.json`, optionally
 * enforces a Vitest `.coverage-thresholds.json` file against the merged totals,
 * and optionally removes the shard input files/directories so downstream scans
 * see only the merged report.
 *
 * Usage:
 *   node scripts/merge-istanbul-coverage.mjs \
 *     --out apps/hospitality/coverage/coverage-final.json \
 *     [--thresholds apps/hospitality/.coverage-thresholds.json] \
 *     [--remove-inputs] \
 *     <shard-1.json> <shard-2.json> [...]
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function locKey(loc) {
  if (!loc?.start || !loc?.end) return "";
  return `${loc.start.line}:${loc.start.column}-${loc.end.line}:${loc.end.column}`;
}

function branchKey(meta) {
  const locs = Array.isArray(meta?.locations) ? meta.locations.map(locKey).join(",") : "";
  return `${meta?.type ?? ""}|${locKey(meta?.loc)}|${locs}`;
}

function fnKey(meta) {
  return `${meta?.name ?? ""}|${locKey(meta?.decl)}|${locKey(meta?.loc)}`;
}

function cloneFileCoverage(entry) {
  const b = {};
  for (const [k, counts] of Object.entries(entry.b ?? {})) {
    b[k] = [...counts];
  }
  return {
    ...entry,
    statementMap: { ...(entry.statementMap ?? {}) },
    fnMap: { ...(entry.fnMap ?? {}) },
    branchMap: { ...(entry.branchMap ?? {}) },
    s: { ...(entry.s ?? {}) },
    f: { ...(entry.f ?? {}) },
    b,
  };
}

function nextNumericKey(map) {
  let max = -1;
  for (const k of Object.keys(map)) {
    const n = Number(k);
    if (Number.isInteger(n) && n > max) max = n;
  }
  return String(max + 1);
}

/**
 * Merge `incoming` Istanbul file coverage into `target` (mutates `target`),
 * matching statements, functions, and branches by source location so even
 * differently-numbered V8 maps across shards combine cleanly.
 */
function mergeFileCoverage(target, incoming) {
  // Statements
  const stmtByLoc = new Map();
  for (const [id, loc] of Object.entries(target.statementMap)) {
    stmtByLoc.set(locKey(loc), id);
  }
  for (const [id, loc] of Object.entries(incoming.statementMap ?? {})) {
    const count = incoming.s?.[id] ?? 0;
    const key = locKey(loc);
    const existingId = key ? stmtByLoc.get(key) : undefined;
    if (existingId !== undefined) {
      target.s[existingId] = (target.s[existingId] ?? 0) + count;
    } else {
      const newId = id in target.statementMap ? nextNumericKey(target.statementMap) : id;
      target.statementMap[newId] = loc;
      target.s[newId] = count;
      if (key) stmtByLoc.set(key, newId);
    }
  }

  // Functions
  const fnByLoc = new Map();
  for (const [id, meta] of Object.entries(target.fnMap)) {
    fnByLoc.set(fnKey(meta), id);
  }
  for (const [id, meta] of Object.entries(incoming.fnMap ?? {})) {
    const count = incoming.f?.[id] ?? 0;
    const key = fnKey(meta);
    const existingId = key ? fnByLoc.get(key) : undefined;
    if (existingId !== undefined) {
      target.f[existingId] = (target.f[existingId] ?? 0) + count;
    } else {
      const newId = id in target.fnMap ? nextNumericKey(target.fnMap) : id;
      target.fnMap[newId] = meta;
      target.f[newId] = count;
      if (key) fnByLoc.set(key, newId);
    }
  }

  // Branches
  const brByLoc = new Map();
  for (const [id, meta] of Object.entries(target.branchMap)) {
    brByLoc.set(branchKey(meta), id);
  }
  for (const [id, meta] of Object.entries(incoming.branchMap ?? {})) {
    const counts = incoming.b?.[id] ?? [];
    const key = branchKey(meta);
    const existingId = key ? brByLoc.get(key) : undefined;
    if (existingId !== undefined) {
      const prev = target.b[existingId] ?? [];
      const len = Math.max(prev.length, counts.length);
      const merged = new Array(len);
      for (let i = 0; i < len; i += 1) {
        merged[i] = (prev[i] ?? 0) + (counts[i] ?? 0);
      }
      target.b[existingId] = merged;
    } else {
      const newId = id in target.branchMap ? nextNumericKey(target.branchMap) : id;
      target.branchMap[newId] = meta;
      target.b[newId] = [...counts];
      if (key) brByLoc.set(key, newId);
    }
  }
}

/** Merge an array of Istanbul coverage-final objects into one. */
export function mergeCoverageMaps(maps) {
  const merged = {};
  for (const cov of maps) {
    for (const [filePath, entry] of Object.entries(cov ?? {})) {
      if (!merged[filePath]) {
        merged[filePath] = cloneFileCoverage(entry);
      } else {
        mergeFileCoverage(merged[filePath], entry);
      }
    }
  }
  return merged;
}

function pct(covered, total) {
  if (total === 0) return 100;
  return Math.round((covered / total) * 10000) / 100;
}

/**
 * Compute Istanbul summary percentages (`lines`, `branches`, `functions`,
 * `statements`) matching `istanbul-lib-coverage` semantics.
 */
export function summarizeCoverage(coverageMap) {
  let stmtTotal = 0;
  let stmtCovered = 0;
  let fnTotal = 0;
  let fnCovered = 0;
  let branchTotal = 0;
  let branchCovered = 0;
  let lineTotal = 0;
  let lineCovered = 0;

  for (const file of Object.values(coverageMap ?? {})) {
    const lineHits = new Map();
    for (const [id, count] of Object.entries(file.s ?? {})) {
      stmtTotal += 1;
      if (count > 0) stmtCovered += 1;
      const line = file.statementMap?.[id]?.start?.line;
      if (typeof line === "number") {
        const prev = lineHits.get(line);
        if (prev === undefined || count > prev) lineHits.set(line, count);
      }
    }
    for (const hits of lineHits.values()) {
      lineTotal += 1;
      if (hits > 0) lineCovered += 1;
    }
    for (const count of Object.values(file.f ?? {})) {
      fnTotal += 1;
      if (count > 0) fnCovered += 1;
    }
    for (const counts of Object.values(file.b ?? {})) {
      for (const count of counts) {
        branchTotal += 1;
        if (count > 0) branchCovered += 1;
      }
    }
  }

  return {
    lines: { covered: lineCovered, total: lineTotal, pct: pct(lineCovered, lineTotal) },
    branches: { covered: branchCovered, total: branchTotal, pct: pct(branchCovered, branchTotal) },
    functions: { covered: fnCovered, total: fnTotal, pct: pct(fnCovered, fnTotal) },
    statements: { covered: stmtCovered, total: stmtTotal, pct: pct(stmtCovered, stmtTotal) },
  };
}

/** Check summary against `{ lines?, branches?, functions?, statements? }` thresholds. */
export function checkThresholds(summary, thresholds) {
  const failures = [];
  for (const metric of ["lines", "branches", "functions", "statements"]) {
    const min = thresholds?.[metric];
    if (typeof min !== "number") continue;
    const actual = summary[metric].pct;
    if (actual < min) {
      failures.push(
        `${metric} coverage ${actual}% (${summary[metric].covered}/${summary[metric].total}) is below threshold ${min}%`
      );
    }
  }
  return failures;
}

export function mergeCoverageFiles({ inputs, outPath, thresholdsPath, removeInputs = false }) {
  if (!inputs || inputs.length === 0) {
    throw new Error("At least one input coverage-final.json path is required");
  }
  const maps = inputs.map((p) => JSON.parse(readFileSync(p, "utf8")));
  const merged = mergeCoverageMaps(maps);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(merged));

  if (removeInputs) {
    const resolvedOut = resolve(outPath);
    for (const input of inputs) {
      const resolvedIn = resolve(input);
      if (resolvedIn === resolvedOut) continue;
      rmSync(resolvedIn, { force: true });
      const parent = dirname(resolvedIn);
      if (parent !== dirname(resolvedOut)) {
        rmSync(parent, { recursive: true, force: true });
      }
    }
  }

  const summary = summarizeCoverage(merged);
  const failures = thresholdsPath
    ? checkThresholds(summary, JSON.parse(readFileSync(thresholdsPath, "utf8")))
    : [];
  return { summary, failures, files: Object.keys(merged).length };
}

function parseArgs(argv) {
  let outPath = null;
  let thresholdsPath = null;
  let removeInputs = false;
  const inputs = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out") {
      outPath = argv[++i];
    } else if (arg === "--thresholds") {
      thresholdsPath = argv[++i];
    } else if (arg === "--remove-inputs") {
      removeInputs = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      inputs.push(arg);
    }
  }
  if (!outPath) throw new Error("Missing required --out <path>");
  return { outPath, thresholdsPath, removeInputs, inputs };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const { summary, failures, files } = mergeCoverageFiles(opts);
  process.stdout.write(
    `Merged ${opts.inputs.length} coverage shards (${files} files) -> ${opts.outPath}: ` +
      `lines ${summary.lines.pct}%, branches ${summary.branches.pct}%, ` +
      `functions ${summary.functions.pct}%, statements ${summary.statements.pct}%\n`
  );
  if (failures.length > 0) {
    for (const f of failures) process.stderr.write(`::error::${f}\n`);
    process.exit(1);
  }
}
