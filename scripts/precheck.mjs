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
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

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

export function buildLanes(flags) {
  const affectedFilter = flags.has("--affected") ? " --filter='...[origin/main]'" : "";

  if (flags.has("--typecheck-only"))
    return [{ name: "typecheck", cmd: `pnpm turbo run typecheck --continue${affectedFilter}` }];
  if (flags.has("--lint-only"))
    return [{ name: "lint", cmd: `pnpm turbo run lint --continue${affectedFilter}` }];
  if (flags.has("--drift-only")) return [{ name: "drift", cmd: DRIFT }];

  const lanes = [
    { name: "lint+typecheck", cmd: `pnpm turbo run lint typecheck --continue${affectedFilter}` },
  ];
  if (!flags.has("--skip-knip")) lanes.push({ name: "knip", cmd: "pnpm check:knip" });
  lanes.push(
    {
      name: "arch-audit",
      cmd: "pnpm check:mcp-servers && pnpm --filter @mbe/cli start check-adr && pnpm --filter @mbe/cli start check-deps",
    },
    { name: "drift", cmd: DRIFT }
  );
  if (!flags.has("--skip-size"))
    lanes.push({
      name: "size",
      cmd: "pnpm turbo run size:check --filter='...[origin/main]'",
    });
  lanes.push({ name: "repo-audit", cmd: "pnpm repo-audit" });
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

function runLane({ name, cmd }) {
  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", cmd], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [child.stdout, child.stderr])
      createInterface({ input: stream }).on("line", (l) => out(`[${name}] ${l}`));
    child.on("close", (code) => resolve({ name, ok: code === 0 }));
  });
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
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
  const results = await Promise.all(buildLanes(flags).map(runLane));
  const failed = results.filter((r) => !r.ok).map((r) => r.name);
  if (failed.length > 0) {
    out(`\n✗ precheck: failed lanes: ${failed.join(", ")}. CI would block this.`);
    process.exit(1);
  }
  out("\n✓ precheck: all CI-blocking lanes pass.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
