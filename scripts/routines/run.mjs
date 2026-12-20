#!/usr/bin/env node
/**
 * run.mjs: run one repo routine on any supported agent CLI.
 *
 *   node scripts/routines/run.mjs <name> [--agent agy|claude|codex|gemini|omp]
 *                                        [--unattended] [--cleanup] [--lock]
 *                                        [--timeout 45m] [--dry-run]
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
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const AGENTS = ["agy", "claude", "codex", "gemini", "omp"];

const DEFAULT_TIMEOUT = "45m";
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ROUTINES_DIR = join(REPO_ROOT, "docs/routines");

/** Default model per agent and tier. null means the CLI's own default. */
const MODELS = {
  agy: { standard: "gemini-4-neon-medium", deep: "gemini-4-neon-high" },
  claude: { standard: "sonnet", deep: "opus" },
  omp: { standard: "sonnet", deep: "opus" },
  codex: { standard: null, deep: null },
  gemini: { standard: null, deep: null },
};

const UNATTENDED_FLAG = {
  agy: "--dangerously-skip-permissions",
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
  const opts = {
    name: undefined,
    agent: "claude",
    dryRun: false,
    unattended: false,
    cleanup: false,
    lock: false,
    timeout: DEFAULT_TIMEOUT,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--agent") opts.agent = argv[(i += 1)];
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--unattended") opts.unattended = true;
    else if (arg === "--cleanup") opts.cleanup = true;
    else if (arg === "--lock") opts.lock = true;
    else if (arg === "--timeout") opts.timeout = argv[(i += 1)];
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else opts.name = arg;
  }
  if (!opts.name) throw new Error("routine name is required");
  if (!AGENTS.includes(opts.agent)) {
    throw new Error(`unknown agent ${opts.agent}; expected one of ${AGENTS.join(", ")}`);
  }
  if (!opts.timeout) throw new Error("--timeout requires a duration value");
  return opts;
}

/**
 * Pure: the headless command for one agent.
 *
 * @param {string} agent
 * @param {{stub: string, tier: string, cwd: string, unattended: boolean, timeout?: string, env: Record<string,string|undefined>}} ctx
 * @returns {{bin: string, args: string[]}}
 */
export function buildCommand(agent, { stub, tier, cwd, unattended, timeout, env }) {
  const override = env[`ROUTINE_MODEL_${agent.toUpperCase()}_${tier.toUpperCase()}`];
  const model = override ?? MODELS[agent][tier];
  const modelArgs = model ? ["--model", model] : [];
  const extra = unattended && UNATTENDED_FLAG[agent] ? [UNATTENDED_FLAG[agent]] : [];
  const printTimeout = timeout ?? DEFAULT_TIMEOUT;

  switch (agent) {
    case "agy":
      return {
        bin: "agy",
        args: [
          "-p",
          stub,
          "--output-format",
          "text",
          "--print-timeout",
          printTimeout,
          ...modelArgs,
          ...extra,
        ],
      };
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

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

/**
 * Acquire an exclusive per-routine PID lockfile. Auto-reaps stale locks whose
 * PID is no longer alive so crashes/reboots never wedge future runs.
 */
export function acquireRoutineLock(name, lockDir = join(homedir(), ".cache", "mbe-routines")) {
  mkdirSync(lockDir, { recursive: true });
  const lockPath = join(lockDir, `${name}.lock`);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(lockPath, `${process.pid}\n`, { flag: "wx" });
      return {
        acquired: true,
        lockPath,
        release: () => {
          rmSync(lockPath, { force: true });
        },
      };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      let existingPid;
      try {
        existingPid = Number.parseInt(readFileSync(lockPath, "utf8").trim(), 10);
      } catch (readErr) {
        if (readErr?.code === "ENOENT") continue;
        throw readErr;
      }
      if (isPidAlive(existingPid)) {
        return { acquired: false, lockPath, existingPid, release: () => {} };
      }
      rmSync(lockPath, { force: true });
    }
  }
  return { acquired: false, lockPath, existingPid: undefined, release: () => {} };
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
  const baseDir = process.env.ROUTINE_WORKTREE_DIR || resolve(REPO_ROOT, "..");
  mkdirSync(baseDir, { recursive: true });
  const dir = join(baseDir, `routine-${name}-${Date.now()}`);
  execFileSync("git", ["-C", REPO_ROOT, "fetch", "-q", "origin", "main"], { stdio: "inherit" });
  execFileSync("git", ["-C", REPO_ROOT, "worktree", "add", "-q", "--detach", dir, "origin/main"], {
    stdio: "inherit",
  });
  execFileSync("pnpm", ["bootstrap:worktree"], { cwd: dir, stdio: "inherit" });
  return dir;
}

function removeRoutineWorktree(cwd) {
  try {
    execFileSync("git", ["-C", REPO_ROOT, "worktree", "remove", "--force", cwd], {
      stdio: "inherit",
    });
  } catch (err) {
    console.error(`routine cleanup warning: failed to remove ${cwd}: ${err.message}`);
  }
}

export function runRoutine(
  argv,
  {
    env = process.env,
    lockDir,
    createWorktreeFn = createWorktree,
    removeWorktreeFn = removeRoutineWorktree,
    spawnFn = spawnSync,
    writeOut = (s) => process.stdout.write(s),
    writeErr = (s) => console.error(s),
  } = {}
) {
  const opts = parseArgs(argv);
  const fm = loadRoutine(opts.name);
  const stub = buildStub(opts.name);
  const tier = tierFor(fm.model);

  if (opts.dryRun) {
    const { bin, args } = buildCommand(opts.agent, {
      stub,
      tier,
      cwd: "<fresh worktree>",
      unattended: opts.unattended,
      timeout: opts.timeout,
      env,
    });
    const plan = {
      routine: opts.name,
      tier,
      cwd: "<fresh worktree>",
      bin,
      args,
      cleanup: opts.cleanup,
      lock: opts.lock,
    };
    writeOut(`${JSON.stringify(plan, null, 2)}\n`);
    return 0;
  }

  let lock;
  if (opts.lock) {
    lock = acquireRoutineLock(opts.name, lockDir);
    if (!lock.acquired) {
      writeErr(
        `routine ${opts.name}: skipped — already running (pid ${lock.existingPid ?? "unknown"})`
      );
      return 0;
    }
  }

  let cwd;
  try {
    cwd = createWorktreeFn(opts.name);
    const { bin, args } = buildCommand(opts.agent, {
      stub,
      tier,
      cwd,
      unattended: opts.unattended,
      timeout: opts.timeout,
      env,
    });
    writeErr(`routine ${opts.name}: ${bin} in ${cwd}`);
    const result = spawnFn(bin, args, { cwd, stdio: "inherit" });
    return result.status ?? 1;
  } finally {
    if (cwd) {
      if (opts.cleanup) {
        removeWorktreeFn(cwd);
      } else {
        writeErr(`worktree left at ${cwd}; remove with: git worktree remove --force ${cwd}`);
      }
    }
    lock?.release();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(runRoutine(process.argv.slice(2)));
  } catch (err) {
    console.error(`routine runner: ${err.message}`);
    process.exit(2);
  }
}
