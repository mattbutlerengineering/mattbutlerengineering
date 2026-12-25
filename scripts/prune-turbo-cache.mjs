#!/usr/bin/env node
/**
 * Prunes `.turbo/cache` so CI's `actions/cache` snapshot stays bounded instead
 * of growing monotonically across commits and overflowing GitHub Actions' 10 GB
 * repository cache limit (which evicts per-task `turbogha_*` remote caches).
 *
 * Retention policy (zero false evictions for HEAD):
 *   1. Pin 100% of task hashes returned by `turbo run build lint typecheck
 *      test:coverage test --dry-run=json` for the current checkout, regardless
 *      of file mtime. Deferred-hashing tasks (ADR-078) report `hash: null`, so
 *      for each one the newest entry whose manifest names its log file is
 *      pinned instead (best effort: the run's real key is unknowable here).
 *   2. Retain remaining (non-pinned) hash groups ordered by newest mtime
 *      descending until total retained size reaches `--max-mb` (default 96 MB).
 *   3. Delete older dead hash groups (`<hash>.tar.zst`, `<hash>-meta.json`,
 *      `<hash>-manifest.json`), leaving any unknown non-hash files untouched.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_MAX_MB = 96;
export const DEFAULT_TASKS = ["build", "lint", "typecheck", "test:coverage", "test"];

const HASH_ENTRY_RE = /^([0-9a-f]+)(?:\.tar\.zst|-meta\.json|-manifest\.json)$/;

/**
 * @param {string[]} argv
 * @returns {{ cacheDir: string, maxMb: number, dryRun: boolean, skipLiveHashes: boolean }}
 */
export function parseArgs(argv) {
  let cacheDir = ".turbo/cache";
  let maxMb = DEFAULT_MAX_MB;
  let dryRun = false;
  let skipLiveHashes = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--skip-live-hashes") {
      skipLiveHashes = true;
    } else if (arg === "--cache-dir") {
      const next = argv[++i];
      if (!next) throw new Error("--cache-dir requires a path");
      cacheDir = next;
    } else if (arg.startsWith("--cache-dir=")) {
      cacheDir = arg.slice("--cache-dir=".length);
    } else if (arg === "--max-mb") {
      const next = argv[++i];
      maxMb = parsePositiveNumber(next);
    } else if (arg.startsWith("--max-mb=")) {
      maxMb = parsePositiveNumber(arg.slice("--max-mb=".length));
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { cacheDir, maxMb, dryRun, skipLiveHashes };
}

/**
 * @param {string | undefined} raw
 * @returns {number}
 */
function parsePositiveNumber(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`--max-mb must be a positive number, got "${raw ?? ""}"`);
  }
  return n;
}

const LOCAL_TURBO_BIN = "node_modules/.bin/turbo";

/**
 * Run `turbo run <tasks> --dry-run=json` using explicit command literals so
 * blobless-checkout spawn guards can statically verify no `git` call is hidden.
 *
 * @param {string[]} tasks
 * @param {string} cwd
 * @returns {string}
 */
function runTurboDryRun(tasks, cwd) {
  const turboArgs = ["run", ...tasks, "--dry-run=json"];
  const execOpts = {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  };
  if (existsSync(resolve(cwd, LOCAL_TURBO_BIN))) {
    return execFileSync(LOCAL_TURBO_BIN, turboArgs, execOpts);
  }
  return execFileSync("pnpm", ["turbo", ...turboArgs], execOpts);
}

/**
 * @param {{
 *   cwd?: string,
 *   tasks?: string[],
 *   runner?: (tasks: string[], cwd: string) => string,
 *   warn?: (msg: string) => void,
 * }} [options]
 * @returns {{ hashes: Set<string>, deferredLogFiles: Set<string> }}
 */
export function collectLiveTasks(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const tasks = options.tasks ?? DEFAULT_TASKS;
  const warn = options.warn ?? ((msg) => process.stderr.write(`${msg}\n`));
  const runner = options.runner ?? runTurboDryRun;

  try {
    const stdout = runner(tasks, cwd);
    const jsonStart = stdout.indexOf("{");
    if (jsonStart === -1) {
      throw new Error("turbo --dry-run=json produced no JSON payload");
    }
    const parsed = JSON.parse(stdout.slice(jsonStart));
    const hashes = new Set();
    const deferredLogFiles = new Set();
    for (const task of parsed.tasks ?? []) {
      if (typeof task?.hash === "string" && task.hash.length > 0) {
        hashes.add(task.hash);
      } else if (task?.hash === null && typeof task.logFile === "string") {
        deferredLogFiles.add(task.logFile);
      }
    }
    return { hashes, deferredLogFiles };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warn(`Warning: failed to collect live turbo hashes (${message}); pruning by mtime only`);
    return { hashes: new Set(), deferredLogFiles: new Set() };
  }
}

/** @param {Parameters<typeof collectLiveTasks>[0]} [options] */
export function collectLiveHashes(options) {
  return collectLiveTasks(options).hashes;
}

/** The task log files a cache entry restores, per its `<hash>-manifest.json`. */
function manifestFiles(group) {
  const manifest = group.files.find((file) => file.endsWith("-manifest.json"));
  if (!manifest) return [];
  try {
    return Object.keys(JSON.parse(readFileSync(manifest, "utf8")).files ?? {});
  } catch {
    // A truncated manifest makes the entry unidentifiable, so it competes on mtime.
    return [];
  }
}

/** Newest entry hash for each deferred task's log file. */
function newestDeferredHashes(groups, deferredLogFiles) {
  if (deferredLogFiles.size === 0) return new Set();
  const newest = new Map();
  for (const group of [...groups].sort((a, b) => a.mtimeMs - b.mtimeMs)) {
    for (const file of manifestFiles(group)) {
      if (deferredLogFiles.has(file)) newest.set(file, group.hash);
    }
  }
  return new Set(newest.values());
}

/**
 * @param {{
 *   cacheDir: string,
 *   maxBytes: number,
 *   pinnedHashes?: Set<string>,
 *   deferredLogFiles?: Set<string>,
 *   dryRun?: boolean,
 * }} options
 */
export function pruneTurboCache({
  cacheDir,
  maxBytes,
  pinnedHashes = new Set(),
  deferredLogFiles = new Set(),
  dryRun = false,
}) {
  if (!existsSync(cacheDir)) {
    return {
      exists: false,
      bytesBefore: 0,
      bytesAfter: 0,
      keptPinned: 0,
      keptRecent: 0,
      deletedHashes: 0,
      deletedFiles: 0,
    };
  }

  /** @type {Map<string, { hash: string, files: string[], bytes: number, mtimeMs: number }>} */
  const groups = new Map();
  let bytesBefore = 0;

  for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const match = HASH_ENTRY_RE.exec(entry.name);
    if (!match) continue;

    const hash = match[1];
    const fullPath = join(cacheDir, entry.name);
    const st = statSync(fullPath);
    bytesBefore += st.size;

    let group = groups.get(hash);
    if (!group) {
      group = { hash, files: [], bytes: 0, mtimeMs: 0 };
      groups.set(hash, group);
    }
    group.files.push(fullPath);
    group.bytes += st.size;
    if (st.mtimeMs > group.mtimeMs) {
      group.mtimeMs = st.mtimeMs;
    }
  }

  let keptBytes = 0;
  let keptPinned = 0;
  let keptRecent = 0;
  let deletedHashes = 0;
  let deletedFiles = 0;

  /** @type {Array<{ hash: string, files: string[], bytes: number, mtimeMs: number }>} */
  const candidates = [];

  const deferredHashes = newestDeferredHashes(groups.values(), deferredLogFiles);

  for (const group of groups.values()) {
    if (pinnedHashes.has(group.hash) || deferredHashes.has(group.hash)) {
      keptBytes += group.bytes;
      keptPinned++;
    } else {
      candidates.push(group);
    }
  }

  // Keep the newest non-pinned hashes that fit within maxBytes.
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const group of candidates) {
    if (keptBytes + group.bytes <= maxBytes) {
      keptBytes += group.bytes;
      keptRecent++;
      continue;
    }
    deletedHashes++;
    for (const filePath of group.files) {
      if (!dryRun) {
        unlinkSync(filePath);
      }
      deletedFiles++;
    }
  }

  return {
    exists: true,
    bytesBefore,
    bytesAfter: keptBytes,
    keptPinned,
    keptRecent,
    deletedHashes,
    deletedFiles,
  };
}

/**
 * @param {ReturnType<typeof pruneTurboCache>} summary
 * @param {{ dryRun?: boolean }} [options]
 * @returns {string}
 */
export function formatSummary(summary, { dryRun = false } = {}) {
  if (!summary.exists) {
    return "No .turbo/cache directory found; nothing to prune.";
  }
  const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(1);
  const verb = dryRun ? "Would prune" : "Pruned";
  return (
    `${verb} .turbo/cache: ${mb(summary.bytesBefore)} MB -> ${mb(summary.bytesAfter)} MB ` +
    `(kept ${summary.keptPinned} pinned + ${summary.keptRecent} recent hashes, ` +
    `deleted ${summary.deletedHashes} dead hashes / ${summary.deletedFiles} files)`
  );
}

/**
 * @param {string[]} [argv]
 */
export function main(argv = process.argv.slice(2)) {
  const { cacheDir, maxMb, dryRun, skipLiveHashes } = parseArgs(argv);
  const resolvedDir = resolve(process.cwd(), cacheDir);
  const live = skipLiveHashes ? undefined : collectLiveTasks({ cwd: process.cwd() });
  const summary = pruneTurboCache({
    cacheDir: resolvedDir,
    maxBytes: Math.round(maxMb * 1024 * 1024),
    pinnedHashes: live?.hashes,
    deferredLogFiles: live?.deferredLogFiles,
    dryRun,
  });
  process.stdout.write(`${formatSummary(summary, { dryRun })}\n`);
}

const isDirectExecution =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main();
}
