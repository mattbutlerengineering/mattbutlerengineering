#!/usr/bin/env node

/**
 * acmm-data.mjs — keep the daily ACMM audit's generated files on the
 * metrics-data branch instead of PR'ing them to `main` every day (#15791).
 *
 * The audit and the marketing build read the same paths as before. `restore`
 * overwrites the committed copies with the data-branch ones, and `save` copies
 * them back. The committed copies on `main` only seed a file the branch does
 * not hold yet, and serve builds that never restore (CI, previews).
 *
 * Usage (after `node scripts/metrics-data.mjs pull`):
 *   node scripts/acmm-data.mjs restore
 *   node scripts/acmm-data.mjs save         # then metrics-data.mjs push
 *   node scripts/acmm-data.mjs prune-docs   # before the docs PR
 */

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIRNAME } from "./metrics-store.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = ".claude/acmm/state.json";
const WORK_LOG = "docs/autonomous-work-log.md";

export const ACMM_FILES = [
  STATE_FILE,
  "apps/marketing/public/acmm-report.json",
  "apps/marketing/public/metrics.json",
  "apps/marketing/public/sensor-report.json",
  "apps/marketing/public/ai-health-trends.json",
].map((path) => ({ path, data: `acmm/${path.split("/").pop()}` }));

/** State fields people set by PR. `main` owns them; the data branch does not. */
const MAIN_OWNED_STATE = ["levelCap", "honestAuditNote"];

/** The ACMM dashboard criterion fails at 30 days; refresh the docs well before. */
const WORK_LOG_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function dataCheckout(root) {
  const dir = join(root, DATA_DIRNAME);
  if (!existsSync(dir)) {
    throw new Error(
      `No metrics-data checkout at ${dir}. Run \`node scripts/metrics-data.mjs pull\`.`
    );
  }
  return dir;
}

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

function parseJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error.message}`, { cause: error });
  }
}

function withMainOwnedFields(data, main) {
  const merged = { ...data };
  for (const key of MAIN_OWNED_STATE) {
    if (key in main) merged[key] = main[key];
    else delete merged[key];
  }
  return merged;
}

export function restoreAcmmData({ root = ROOT } = {}) {
  const dir = dataCheckout(root);
  // Parse every file before copying any, so a broken one leaves `main` intact.
  const found = ACMM_FILES.map(({ path, data }) => ({
    path,
    from: join(dir, data),
    to: join(root, path),
  }))
    .filter(({ from }) => existsSync(from))
    .map((file) => ({ ...file, json: parseJson(file.from) }));

  for (const { path, from, to, json } of found) {
    if (path === STATE_FILE && existsSync(to)) {
      const merged = withMainOwnedFields(json, parseJson(to));
      writeFileSync(to, `${JSON.stringify(merged, null, 2)}\n`);
    } else {
      copy(from, to);
    }
  }
}

export function saveAcmmData({ root = ROOT } = {}) {
  const dir = dataCheckout(root);
  for (const { path, data } of ACMM_FILES) {
    const from = join(root, path);
    if (existsSync(from)) copy(from, join(dir, data));
  }
}

/** Is the work log committed on `main` old enough to be worth a PR? */
export function workLogDue(committedLog, now = Date.now()) {
  const match = /^Last successful collection: (\S+)$/m.exec(committedLog);
  const collectedAt = Date.parse(match?.[1]);
  return Number.isNaN(collectedAt) || now - collectedAt >= WORK_LOG_MAX_AGE_MS;
}

/** Drop the day's work-log edit unless the docs PR is needed anyway. */
function pruneDocs(root = ROOT) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const readmeChanged = git("status", "--porcelain", "--", "README.md").trim() !== "";
  if (readmeChanged || workLogDue(git("show", `HEAD:${WORK_LOG}`))) return;
  git("checkout", "--", WORK_LOG);
}

const COMMANDS = {
  restore: () => restoreAcmmData(),
  save: () => saveAcmmData(),
  "prune-docs": () => pruneDocs(),
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = COMMANDS[process.argv[2]];
  if (!command) {
    process.stderr.write("[acmm-data] Usage: acmm-data.mjs <restore|save|prune-docs>\n");
    process.exit(1);
  }
  command();
}
