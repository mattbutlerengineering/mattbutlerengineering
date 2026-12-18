#!/usr/bin/env node
/**
 * run.mjs: run one repo routine on any supported agent CLI.
 *
 *   node scripts/routines/run.mjs <name> [--agent claude|codex|gemini|omp]
 *                                        [--unattended] [--dry-run]
 *
 * The prompt of record is `docs/routines/<name>.md`. Every scheduler (a
 * claude.ai trigger, launchd, cron, GitHub Actions) sends the same stub from
 * `buildStub`, so editing a routine is a merged PR with no live-trigger step.
 *
 * The routine runs in a fresh git worktree off `origin/main`. `--unattended`
 * adds the CLI's no-approval flag; use it only for scheduled runs, since the
 * worktree is the only boundary.
 *
 * @module routines/run
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const AGENTS = ["claude", "codex", "gemini", "omp"];

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ROUTINES_DIR = join(REPO_ROOT, "docs/routines");

/** Default model per agent and tier. null means the CLI's own default. */
const MODELS = {
  claude: { standard: "sonnet", deep: "opus" },
  omp: { standard: "sonnet", deep: "opus" },
  codex: { standard: null, deep: null },
  gemini: { standard: null, deep: null },
};

const UNATTENDED_FLAG = {
  claude: "--dangerously-skip-permissions",
  codex: "--dangerously-bypass-approvals-and-sandbox",
  gemini: "--yolo",
  omp: null,
};

/** Pure: scalar `key: value` lines of a leading `---` block. */
export function parseFrontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---(\n|$)/);
  if (!match) return {};
  const fields = {};
  for (const line of match[1].split("\n")) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) fields[kv[1]] = kv[2].trim().replace(/^"(.*)"$/, "$1");
  }
  return fields;
}

/** Pure: opus models run the deep tier, everything else the standard tier. */
export function tierFor(model) {
  return /opus/i.test(model ?? "") ? "deep" : "standard";
}

/** Pure: the one prompt every scheduler sends for routine `name`. */
export function buildStub(name) {
  return [
    `You are running the repo routine ${name}.`,
    `Read docs/routines/${name}.md from this checkout, then execute the fenced block under its "## Prompt" heading exactly as written.`,
    "That file is the whole instruction. Nothing else in this message adds to it.",
  ].join(" ");
}

/** Pure: parse argv (without node and script path). */
export function parseArgs(argv) {
  const opts = { name: undefined, agent: "claude", dryRun: false, unattended: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--agent") opts.agent = argv[(i += 1)];
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--unattended") opts.unattended = true;
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else opts.name = arg;
  }
  if (!opts.name) throw new Error("routine name is required");
  if (!AGENTS.includes(opts.agent)) {
    throw new Error(`unknown agent ${opts.agent}; expected one of ${AGENTS.join(", ")}`);
  }
  return opts;
}

/**
 * Pure: the headless command for one agent.
 *
 * @param {string} agent
 * @param {{stub: string, tier: string, cwd: string, unattended: boolean, env: Record<string,string|undefined>}} ctx
 * @returns {{bin: string, args: string[]}}
 */
export function buildCommand(agent, { stub, tier, cwd, unattended, env }) {
  const override = env[`ROUTINE_MODEL_${agent.toUpperCase()}_${tier.toUpperCase()}`];
  const model = override ?? MODELS[agent][tier];
  const modelArgs = model ? ["--model", model] : [];
  const extra = unattended && UNATTENDED_FLAG[agent] ? [UNATTENDED_FLAG[agent]] : [];

  switch (agent) {
    case "claude":
      return { bin: "claude", args: ["-p", stub, ...modelArgs, ...extra] };
    case "codex":
      return {
        bin: "codex",
        args: ["exec", "-C", cwd, ...(model ? ["-m", model] : []), ...extra, stub],
      };
    case "gemini":
      return {
        bin: "gemini",
        args: ["-p", stub, ...(model ? ["-m", model] : []), ...extra],
      };
    case "omp":
      return { bin: "omp", args: ["-p", ...modelArgs, ...extra, stub] };
    default:
      throw new Error(`unknown agent ${agent}`);
  }
}

function loadRoutine(name) {
  const file = join(ROUTINES_DIR, `${name}.md`);
  if (!/^[a-z0-9-]+$/.test(name) || !existsSync(file)) {
    throw new Error(`no routine file docs/routines/${name}.md`);
  }
  const fm = parseFrontmatter(readFileSync(file, "utf8"));
  if (fm.status === "retired") throw new Error(`routine ${name} is retired`);
  return fm;
}

function createWorktree(name) {
  const dir = join(REPO_ROOT, "..", `routine-${name}-${Date.now()}`);
  execFileSync("git", ["-C", REPO_ROOT, "fetch", "-q", "origin", "main"], { stdio: "inherit" });
  execFileSync("git", ["-C", REPO_ROOT, "worktree", "add", "-q", "--detach", dir, "origin/main"], {
    stdio: "inherit",
  });
  execFileSync("pnpm", ["bootstrap:worktree"], { cwd: dir, stdio: "inherit" });
  return dir;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const fm = loadRoutine(opts.name);
  const stub = buildStub(opts.name);
  const tier = tierFor(fm.model);

  if (opts.dryRun) {
    const { bin, args } = buildCommand(opts.agent, {
      stub,
      tier,
      cwd: "<fresh worktree>",
      unattended: opts.unattended,
      env: process.env,
    });
    const plan = { routine: opts.name, tier, cwd: "<fresh worktree>", bin, args };
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    return 0;
  }

  const cwd = createWorktree(opts.name);
  const { bin, args } = buildCommand(opts.agent, {
    stub,
    tier,
    cwd,
    unattended: opts.unattended,
    env: process.env,
  });
  console.error(`routine ${opts.name}: ${bin} in ${cwd}`);
  const result = spawnSync(bin, args, { cwd, stdio: "inherit" });
  console.error(`worktree left at ${cwd}; remove with: git worktree remove --force ${cwd}`);
  return result.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main());
  } catch (err) {
    console.error(`routine runner: ${err.message}`);
    process.exit(2);
  }
}
