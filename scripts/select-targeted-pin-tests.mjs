#!/usr/bin/env node

/**
 * select-targeted-pin-tests.mjs — maps changed repo paths to the relevant
 * subset of `scripts/__tests__/*.test.*` pin tests.
 *
 * Full `pnpm --dir scripts test` runs 550+ files (~5 min), so agents skip it
 * before push and discover repo-wide pin failures in CI. Running only the pin
 * tests covering changed surfaces finishes in seconds with zero loss of
 * coverage for those paths.
 *
 * Usage:
 *   node scripts/select-targeted-pin-tests.mjs [--base <ref>] [--run]
 */

import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TESTS_DIR = join(ROOT, "scripts", "__tests__");

/**
 * Rules mapping a changed repo-relative path to predicate(s) over test file
 * basenames in `scripts/__tests__/`.
 *
 * @type {Array<{ match: (file: string) => boolean, select: (testName: string, file: string) => boolean }>}
 */
const RULES = [
  // Editing a script test runs itself.
  {
    match: (f) => f.startsWith("scripts/__tests__/"),
    select: (t, f) => t === basename(f),
  },
  // Editing scripts/<stem>.* runs <stem>.test.* and <stem>-*.test.*.
  {
    match: (f) => f.startsWith("scripts/") && !f.startsWith("scripts/__tests__/"),
    select: (t, f) => {
      const stem = basename(f).replace(/\.[^.]+$/, "");
      return (
        t === `${stem}.test.mjs` ||
        t === `${stem}.test.js` ||
        t === `${stem}.test.ts` ||
        t.startsWith(`${stem}-`) ||
        ((f === "scripts/run-repo-audit.mjs" || stem.startsWith("check-")) &&
          (t.startsWith("check-fitness-check-wiring") || t === "run-repo-audit.test.mjs"))
      );
    },
  },
  // GitHub workflow changes: workflow-specific pins + global workflow hygiene pins.
  {
    match: (f) => f.startsWith(".github/workflows/"),
    select: (t, f) => {
      const wf = basename(f).replace(/\.(yml|yaml)$/, "");
      if (t.startsWith(`${wf}-`) || t === `${wf}.test.mjs` || t.includes(`-${wf}-`)) return true;
      if (
        t.startsWith("check-workflow-") ||
        t.startsWith("check-action-pins") ||
        t.startsWith("check-ci-gate-coverage") ||
        t.startsWith("check-ci-dispatch")
      ) {
        return true;
      }
      if (wf === "ci" && (t.startsWith("local-ci-precheck") || t.startsWith("ci-"))) return true;
      return false;
    },
  },
  // Claude hooks or settings.json: hook wiring, timeouts, and dispatcher/hook tests.
  {
    match: (f) => f.startsWith(".claude/hooks/") || f === ".claude/settings.json",
    select: (t, f) => {
      const stem = basename(f).replace(/\.[^.]+$/, "");
      return (
        t.startsWith(stem) ||
        t.startsWith("check-hook-wiring") ||
        t.startsWith("check-hooks-active") ||
        t.startsWith("hook-") ||
        (f === ".claude/settings.json" &&
          (t.startsWith("post-edit-") ||
            t.startsWith("pre-push-") ||
            t.startsWith("run-related-tests-")))
      );
    },
  },
  // Claude skills: skill wiring + matching skill name.
  {
    match: (f) => f.startsWith(".claude/skills/"),
    select: (t, f) => {
      const skill = f.split("/")[2] ?? "";
      return t.startsWith("check-skill-") || (skill.length > 0 && t.includes(skill));
    },
  },
  // Prisma schemas and migrations.
  {
    match: (f) =>
      f.includes("/prisma/") || f.endsWith("schema.prisma") || f.includes("/migrations/"),
    select: (t) =>
      t.includes("prisma") || t.includes("migration") || t.startsWith("check-schema-compat"),
  },
  // Rialto design system package.
  {
    match: (f) => f.startsWith("packages/rialto/"),
    select: (t) =>
      t.includes("rialto") ||
      t.startsWith("component-guidance") ||
      t.startsWith("check-phantom-tokens") ||
      t.startsWith("check-story-coverage"),
  },
  // Hospitality app.
  {
    match: (f) => f.startsWith("apps/hospitality/"),
    select: (t) =>
      t.includes("hospitality") ||
      t.includes("i18n") ||
      t.startsWith("check-guest-booking-path") ||
      t.startsWith("check-phantom-tokens") ||
      t.startsWith("app-html-") ||
      t.startsWith("app-lint-"),
  },
  // Instruction files, routines, and top-level docs.
  {
    match: (f) =>
      f === "CLAUDE.md" ||
      f === "AGENTS.md" ||
      f === ".cursorrules" ||
      f.startsWith("docs/routines/") ||
      f.startsWith(".claude/rules/"),
    select: (t) =>
      t.includes("claude-md") ||
      t.includes("cursorrules") ||
      t.includes("instruction") ||
      t.includes("routine") ||
      t.includes("package-references") ||
      t.includes("agents-reference") ||
      t.includes("gotcha"),
  },
  // Root workspace/dependency manifests.
  {
    match: (f) =>
      f === "package.json" ||
      f === "pnpm-workspace.yaml" ||
      f === "turbo.json" ||
      f.endsWith("/package.json"),
    select: (t, f) =>
      t.startsWith("check-dep-") ||
      t.startsWith("check-package-") ||
      t.startsWith("check-fitness-check-wiring") ||
      t.startsWith("ci-test-shards") ||
      (f === "package.json" && t === "run-repo-audit.test.mjs"),
  },
];

/**
 * Pure selector: maps changed repo-relative file paths to sorted, unique
 * `scripts/__tests__/<file>` paths from `availableTests`.
 *
 * @param {readonly string[]} changedFiles
 * @param {readonly string[]} availableTests
 * @returns {string[]}
 */
export function selectTargetedPinTests(changedFiles, availableTests) {
  if (!changedFiles.length || !availableTests.length) return [];
  const selected = new Set();

  for (const rawFile of changedFiles) {
    const file = rawFile.replace(/^\.\//, "");
    const activeRules = RULES.filter((rule) => rule.match(file));
    if (activeRules.length === 0) continue;

    for (const testName of availableTests) {
      if (activeRules.some((rule) => rule.select(testName, file))) {
        selected.add(`scripts/__tests__/${testName}`);
      }
    }
  }

  return [...selected].sort();
}

function listChangedFiles(baseRef) {
  const files = new Set();

  const committed = spawnSync("git", ["diff", "--name-only", `${baseRef}...HEAD`], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (committed.status === 0 && committed.stdout) {
    for (const line of committed.stdout
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)) {
      files.add(line);
    }
  }

  const dirty = spawnSync("git", ["status", "--porcelain"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (dirty.status === 0 && dirty.stdout) {
    for (const line of dirty.stdout.split("\n")) {
      const path = line.slice(3).trim();
      if (path) files.add(path.includes(" -> ") ? path.split(" -> ").pop() : path);
    }
  }

  return [...files];
}

function listAvailableTests() {
  return readdirSync(TESTS_DIR).filter((name) => /\.test\.(mjs|js|ts)$/.test(name));
}

function parseCliArgs(argv) {
  let base = "origin/main";
  let run = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--run") {
      run = true;
    } else if (arg === "--base" && argv[i + 1]) {
      base = argv[++i];
    } else if (arg.startsWith("--base=")) {
      base = arg.slice("--base=".length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { base, run };
}

async function main() {
  const { base, run } = parseCliArgs(process.argv.slice(2));
  const changed = listChangedFiles(base);
  const tests = selectTargetedPinTests(changed, listAvailableTests());

  if (!run) {
    for (const t of tests) process.stdout.write(`${t}\n`);
    return;
  }

  if (tests.length === 0) {
    process.stdout.write("[targeted-pin-tests] no matching scripts pin tests for changed files.\n");
    return;
  }

  process.stdout.write(
    `[targeted-pin-tests] running ${tests.length} pin test file(s) for ${changed.length} changed file(s)...\n`
  );
  const res = spawnSync(
    "pnpm",
    ["exec", "vitest", "run", "--config", "scripts/vitest.config.mjs", ...tests],
    { cwd: ROOT, stdio: "inherit" }
  );
  process.exit(res.status ?? 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
