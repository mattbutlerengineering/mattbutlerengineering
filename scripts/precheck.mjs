#!/usr/bin/env node

/**
 * One plain command for every CI-mirror lane (#12133). Runs the blocking
 * checks of CI's `static-checks` and `build` jobs in parallel, prefixes each
 * output line with its lane name, and exits 1 when any lane fails.
 * `.claude/skills/local-ci-precheck/SKILL.md` documents the lanes.
 *
 * Usage: node scripts/precheck.mjs [--skip-install] [--skip-knip] [--skip-size]
 *          [--affected] [--targeted-tests] [--include-tests]
 *          [--typecheck-only] [--lint-only] [--drift-only]
 */

import { spawn, spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { acquirePrecheckLock, LOCK_HELD_ENV } from "./precheck-lock.mjs";

const FLAGS = new Set([
  "--skip-install",
  "--skip-knip",
  "--skip-size",
  "--affected",
  "--targeted-tests",
  "--include-tests",
  "--typecheck-only",
  "--lint-only",
  "--drift-only",
]);

export function parseArgs(argv) {
  const unknown = argv.filter((a) => !FLAGS.has(a));
  if (unknown.length > 0) throw new Error(`Unknown flag: ${unknown.join(", ")}`);
  return new Set(argv);
}

// arch-audit and drift both need @mbe/cli built; main() builds it once, up
// front, so the two lanes never run a second concurrent cache-miss tsc build
// of the same packages (#12763 — doubled CPU time for duplicated work).
const BUILD_CLI = "pnpm build --filter '@mbe/cli...'";

const DRIFT =
  "pnpm graph >/dev/null && pnpm generate:dep-graph >/dev/null && git diff --exit-code --stat -- docs/architecture/dependency-graph.md infrastructure/worker/dep-graph.json";

const RUN_REPO_AUDIT_MANIFEST_TEST =
  "pnpm exec vitest run --config scripts/vitest.config.mjs scripts/__tests__/run-repo-audit.test.mjs";

// Turbo's default of 10 tasks at once is too many for a 16 GB laptop (#14184).
const LINT_TYPECHECK_CONCURRENCY = 3;

export function buildLanes(flags) {
  const affectedFilter = flags.has("--affected") ? " --filter='...[origin/main]'" : "";

  if (flags.has("--typecheck-only"))
    return [{ name: "typecheck", cmd: `pnpm turbo run typecheck --continue${affectedFilter}` }];
  if (flags.has("--lint-only"))
    return [{ name: "lint", cmd: `pnpm turbo run lint --continue${affectedFilter}` }];
  if (flags.has("--drift-only")) return [{ name: "drift", cmd: DRIFT }];

  const lanes = [
    {
      name: "lint+typecheck",
      cmd: `pnpm turbo run lint typecheck --continue --concurrency=${LINT_TYPECHECK_CONCURRENCY}${affectedFilter}`,
    },
  ];
  if (!flags.has("--skip-knip")) lanes.push({ name: "knip", cmd: "pnpm check:knip" });
  lanes.push(
    {
      name: "arch-audit",
      cmd: "pnpm check:mcp-servers && pnpm turbo boundaries && pnpm --filter @mbe/cli start check-adr && pnpm --filter @mbe/cli start check-deps",
    },
    { name: "drift", cmd: DRIFT }
  );
  if (!flags.has("--skip-size"))
    lanes.push({
      name: "size",
      cmd: "pnpm turbo run size:check --filter='...[origin/main]'",
    });
  lanes.push({
    name: "repo-audit",
    cmd: `s1=0; s2=0; pnpm repo-audit || s1=$?; ${RUN_REPO_AUDIT_MANIFEST_TEST} || s2=$?; exit $((s1 || s2))`,
  });
  if (flags.has("--include-tests")) {
    lanes.push({
      name: "tests",
      cmd: "s1=0; s2=0; pnpm --dir scripts test || s1=$?; pnpm turbo test:coverage --concurrency=2 --filter='...[origin/main]' --filter='!@mbe/scripts' || s2=$?; exit $((s1 || s2))",
    });
  } else if (flags.has("--targeted-tests")) {
    lanes.push({
      name: "targeted-tests",
      cmd: "s1=0; s2=0; node scripts/select-targeted-pin-tests.mjs --run || s1=$?; pnpm turbo test:coverage --concurrency=2 --filter='...[origin/main]' --filter='!@mbe/scripts' || s2=$?; exit $((s1 || s2))",
    });
  }
  return lanes;
}

/** True when any lane this run will fire (arch-audit, drift) needs @mbe/cli built first. */
export function needsCliBuild(flags) {
  return buildLanes(flags).some((l) => l.name === "arch-audit" || l.name === "drift");
}

// Lanes use repo-relative paths, so always run from the repo root (the Bash
// reference does the same with `cd "$(git rev-parse --show-toplevel)"`).
const ROOT = fileURLToPath(new URL("..", import.meta.url));

const out = (line) => process.stdout.write(`${line}\n`);

const KNIP_MAX_OLD_SPACE_FLAG = "--max-old-space-size=4096";

/**
 * Returns the environment for a precheck lane. `knip` runs across the full
 * monorepo and can OOM (exit 137) under Node's default heap limit, so bump its
 * heap unless the caller already supplied `--max-old-space-size`.
 */
export function envForLane(lane, baseEnv = process.env) {
  if (lane.name !== "knip") return baseEnv;
  const existing = baseEnv.NODE_OPTIONS ?? "";
  if (existing.includes("--max-old-space-size")) return baseEnv;
  const nodeOptions = existing.trim()
    ? `${existing.trim()} ${KNIP_MAX_OLD_SPACE_FLAG}`
    : KNIP_MAX_OLD_SPACE_FLAG;
  return { ...baseEnv, NODE_OPTIONS: nodeOptions };
}

// `size` would race `lint+typecheck` on workspace `dist/*.d.ts` files, and
// `knip` is too memory-heavy to run beside it (#14184).
const AFTER_LINT_TYPECHECK = new Set(["knip", "size"]);

/**
 * Runs lanes in parallel, except that `knip` and `size` wait until
 * `lint+typecheck` settles. Results preserve the input `lanes` order.
 */
export async function runLanes(lanes, runner = runLane) {
  const lintIdx = lanes.findIndex((l) => l.name === "lint+typecheck");
  if (lintIdx === -1) return Promise.all(lanes.map(runner));

  const lint = runner(lanes[lintIdx]);
  const afterLint = (lane) =>
    lint.then(
      () => runner(lane),
      () => runner(lane)
    );
  return Promise.all(
    lanes.map((lane, i) => {
      if (i === lintIdx) return lint;
      return AFTER_LINT_TYPECHECK.has(lane.name) ? afterLint(lane) : runner(lane);
    })
  );
}

function runLane(lane) {
  const { name, cmd } = lane;
  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", cmd], {
      cwd: ROOT,
      env: envForLane(lane),
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [child.stdout, child.stderr])
      createInterface({ input: stream }).on("line", (l) => out(`[${name}] ${l}`));
    child.on("close", (code) => resolve({ name, ok: code === 0 }));
  });
}

/**
 * Computes the git tree SHA of the current working tree (including unstaged and
 * untracked non-ignored files) using a temporary index file so the repository's
 * real index is never touched. Returns null if git fails.
 */
export function computeWorkingTreeHash(cwd = ROOT) {
  const tmpIndex = join(tmpdir(), `mbe-precheck-idx-${process.pid}-${Date.now()}`);
  const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
  const git = (...args) =>
    spawnSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    const read = git("read-tree", "HEAD");
    if (read.status !== 0) return null;
    const add = git("add", "-A");
    if (add.status !== 0) return null;
    const tree = git("write-tree");
    if (tree.status !== 0) return null;
    const hash = tree.stdout.trim();
    return /^[0-9a-f]{40}$/.test(hash) ? hash : null;
  } finally {
    rmSync(tmpIndex, { force: true });
  }
}

/**
 * Records pass stamps in `<git-dir>/precheck-pass-sha` when a precheck run
 * passed all lanes that `.claude/hooks/pre-push-typecheck.sh` checks
 * (`lint+typecheck`, `knip`, `repo-audit`, and `tests` or `targeted-tests`):
 *   - `tree:<working-tree-hash>|<origin/main>` — survives a clean `git commit`
 *     of the exact verified working tree so workers running precheck before
 *     commit still hit the cache on `git push` (and fail closed on any edit).
 *   - `<HEAD>|<origin/main>` — written too when the working tree is clean.
 */
export function recordPrecheckPassStamp(lanes, cwd = ROOT) {
  const names = new Set(lanes.map((l) => l.name));
  const coversPushHook =
    names.has("lint+typecheck") &&
    names.has("knip") &&
    names.has("repo-audit") &&
    (names.has("tests") || names.has("targeted-tests"));
  if (!coversPushHook) return;

  const git = (...args) =>
    spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const gitDir = git("rev-parse", "--path-format=absolute", "--git-dir");
  const head = git("rev-parse", "HEAD");
  const base = git("rev-parse", "--verify", "origin/main");
  if (gitDir.status !== 0 || head.status !== 0 || base.status !== 0) return;

  const baseSha = base.stdout.trim();
  const lines = [];
  const treeHash = computeWorkingTreeHash(cwd);
  if (treeHash) lines.push(`tree:${treeHash}|${baseSha}`);

  const dirty = git("status", "--porcelain");
  if (dirty.status === 0 && dirty.stdout.trim() === "") {
    lines.push(`${head.stdout.trim()}|${baseSha}`);
  }
  if (lines.length === 0) return;

  try {
    writeFileSync(join(gitDir.stdout.trim(), "precheck-pass-sha"), `${lines.join("\n")}\n`);
  } catch (err) {
    process.stderr.write(`[precheck] warning: could not write pass stamp: ${err.message}\n`);
  }
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  if ((await acquirePrecheckLock()).held) process.env[LOCK_HELD_ENV] = "1";
  const only = ["--typecheck-only", "--lint-only", "--drift-only"].some((f) => flags.has(f));
  if (!only && !flags.has("--skip-install")) {
    const r = spawnSync("pnpm", ["install", "--frozen-lockfile"], {
      cwd: ROOT,
      stdio: "inherit",
    });
    if (r.status !== 0) process.exit(1);
  }
  if (needsCliBuild(flags)) {
    const r = spawnSync("bash", ["-c", BUILD_CLI], { cwd: ROOT, stdio: "inherit" });
    if (r.status !== 0) process.exit(1);
  }
  const lanes = buildLanes(flags);
  const results = await runLanes(lanes, runLane);
  const failed = results.filter((r) => !r.ok).map((r) => r.name);
  if (failed.length > 0) {
    out(`\n✗ precheck: failed lanes: ${failed.join(", ")}. CI would block this.`);
    process.exit(1);
  }
  recordPrecheckPassStamp(lanes);
  out("\n✓ precheck: all CI-blocking lanes pass.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
