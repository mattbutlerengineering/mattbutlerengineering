#!/usr/bin/env node
/**
 * install-launchd.mjs: generate and load macOS launchd agents for repo routines.
 *
 *   node scripts/routines/install-launchd.mjs [--agent agy|claude|codex|gemini|omp]
 *                                             [--profile daily|all]
 *                                             [--only name1,name2]
 *                                             [--exclude name1,name2]
 *                                             [--repo-root /path/to/repo]
 *                                             [--dry-run] [--uninstall]
 *
 * Reads `cron:` from `docs/routines/mbe-*.md` frontmatter (skipping retired
 * routines), writes `~/Library/LaunchAgents/com.mbe.routine.<name>.plist`,
 * and loads each plist via `launchctl bootstrap gui/<uid>`.
 *
 * @module routines/install-launchd
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENTS, parseFrontmatter } from "./run.mjs";

const LABEL_PREFIX = "com.mbe.routine.";
const PROFILES = ["daily", "all"];
const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripCronTz(cronExpr) {
  return cronExpr.trim().replace(/^CRON_TZ=\S+\s+/, "");
}

function expandField(field, min, max, label) {
  if (field === "*") return null;
  const stepMatch = field.match(/^\*\/(\d+)$/);
  if (stepMatch) {
    const step = Number.parseInt(stepMatch[1], 10);
    if (!Number.isInteger(step) || step <= 0) throw new Error(`invalid ${label} step in cron`);
    const values = [];
    for (let v = min; v <= max; v += step) values.push(v);
    return values;
  }
  if (/^\d+(,\d+)*$/.test(field)) {
    const values = field.split(",").map((s) => Number.parseInt(s, 10));
    for (const v of values) {
      if (v < min || v > max) throw new Error(`${label} ${v} out of range [${min}, ${max}]`);
    }
    return values;
  }
  throw new Error(`unsupported ${label} cron field "${field}"`);
}

/**
 * Pure: convert a 5-field cron expression (with optional leading `CRON_TZ=...`)
 * into an array of macOS launchd `StartCalendarInterval` dictionaries.
 *
 * @param {string} cronExpr
 * @returns {Array<Record<string, number>>}
 */
export function parseCronToCalendarIntervals(cronExpr) {
  const parts = stripCronTz(cronExpr).split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(`invalid cron expression "${cronExpr}": expected 5 fields`);
  }
  const [minF, hourF, domF, monthF, dowF] = parts;
  const minutes = expandField(minF, 0, 59, "minute");
  const hours = expandField(hourF, 0, 23, "hour");
  const days = expandField(domF, 1, 31, "day");
  const months = expandField(monthF, 1, 12, "month");
  const weekdays = expandField(dowF, 0, 7, "weekday");

  let intervals = [{}];
  const multiply = (key, values) => {
    if (!values) return;
    intervals = intervals.flatMap((entry) =>
      values.map((v) => ({ ...entry, [key]: key === "Weekday" && v === 7 ? 0 : v }))
    );
  };

  multiply("Month", months);
  multiply("Day", days);
  multiply("Weekday", weekdays);
  multiply("Hour", hours);
  multiply("Minute", minutes);
  return intervals;
}

function isHighFrequencyCron(cronExpr) {
  const parts = stripCronTz(cronExpr).split(/\s+/);
  if (parts.length !== 5) return false;
  const hourField = parts[1];
  return hourField === "*" || hourField.includes("/") || hourField.includes(",");
}

/**
 * Pure: filter routine descriptors by retired status, profile, --only, and --exclude.
 */
export function selectRoutines(routines, { profile = "daily", only, exclude } = {}) {
  const onlySet = only && only.length > 0 ? new Set(only) : null;
  const excludeSet = exclude && exclude.length > 0 ? new Set(exclude) : null;

  return routines.filter((r) => {
    if (r.status === "retired") return false;
    if (!r.cron) return false;
    if (onlySet && !onlySet.has(r.name)) return false;
    if (excludeSet && excludeSet.has(r.name)) return false;
    if (!onlySet && profile === "daily" && isHighFrequencyCron(r.cron)) return false;
    return true;
  });
}

function renderIntervalXml(interval) {
  const keys = ["Month", "Day", "Weekday", "Hour", "Minute"];
  const lines = keys
    .filter((k) => interval[k] !== undefined)
    .map((k) => `      <key>${k}</key><integer>${interval[k]}</integer>`);
  return `    <dict>\n${lines.join("\n")}\n    </dict>`;
}

/**
 * Pure: render one launchd plist XML document for a repo routine.
 */
export function buildLaunchdPlist({ name, cron, agent, nodeBin, repoRoot, homeDir, pathEnv }) {
  const label = `${LABEL_PREFIX}${name}`;
  const runScript = join(repoRoot, "scripts", "routines", "run.mjs");
  const logFile = join(homeDir, "Library", "Logs", "mbe-routines", `${name}.log`);
  const worktreeDir = join(homeDir, ".cache", "mbe-routines", "worktrees");
  const intervals = parseCronToCalendarIntervals(cron);
  const calendarXml =
    intervals.length === 1
      ? `  <key>StartCalendarInterval</key>\n${renderIntervalXml(intervals[0]).replace(/^ {4}/gm, "  ")}`
      : `  <key>StartCalendarInterval</key>\n  <array>\n${intervals.map(renderIntervalXml).join("\n")}\n  </array>`;

  const programArgs = [
    nodeBin,
    runScript,
    name,
    "--agent",
    agent,
    "--unattended",
    "--cleanup",
    "--lock",
  ]
    .map((a) => `    <string>${xmlEscape(a)}</string>`)
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(label)}</string>
  <key>ProgramArguments</key>
  <array>
${programArgs}
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(repoRoot)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>${xmlEscape(homeDir)}</string>
    <key>PATH</key>
    <string>${xmlEscape(pathEnv)}</string>
    <key>ROUTINE_WORKTREE_DIR</key>
    <string>${xmlEscape(worktreeDir)}</string>
  </dict>
${calendarXml}
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>${xmlEscape(logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(logFile)}</string>
</dict>
</plist>
`;
}

/** Pure: parse CLI arguments for install-launchd.mjs. */
export function parseInstallerArgs(argv) {
  const opts = {
    agent: "agy",
    profile: "daily",
    only: undefined,
    exclude: undefined,
    repoRoot: DEFAULT_REPO_ROOT,
    dryRun: false,
    uninstall: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--agent") opts.agent = argv[(i += 1)];
    else if (arg === "--profile") opts.profile = argv[(i += 1)];
    else if (arg === "--only") {
      opts.only = (argv[(i += 1)] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--exclude") {
      opts.exclude = (argv[(i += 1)] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--repo-root") opts.repoRoot = resolve(argv[(i += 1)]);
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--uninstall") opts.uninstall = true;
    else throw new Error(`unknown option ${arg}`);
  }
  if (!AGENTS.includes(opts.agent)) {
    throw new Error(`unknown agent ${opts.agent}; expected one of ${AGENTS.join(", ")}`);
  }
  if (!PROFILES.includes(opts.profile)) {
    throw new Error(`unknown profile ${opts.profile}; expected one of ${PROFILES.join(", ")}`);
  }
  return opts;
}

function loadAllRoutines(repoRoot) {
  const dir = join(repoRoot, "docs", "routines");
  return readdirSync(dir)
    .filter((f) => /^mbe-.*\.md$/.test(f))
    .sort()
    .map((file) => {
      const name = file.replace(/\.md$/, "");
      const fm = parseFrontmatter(readFileSync(join(dir, file), "utf8"));
      return {
        name,
        cron: fm.cron,
        cadence: fm.cadence,
        status: fm.status ?? "active",
      };
    });
}

function buildPathEnv(homeDir) {
  const candidates = [
    join(homeDir, ".local", "bin"),
    dirname(process.execPath),
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
  const existing = (process.env.PATH ?? "").split(":").filter(Boolean);
  return [...new Set([...candidates, ...existing])].join(":");
}

function bootoutIfLoaded(uid, label, plistPath, execLaunchctl) {
  try {
    execLaunchctl(["bootout", `gui/${uid}/${label}`], { stdio: "ignore" });
  } catch (err) {
    if (existsSync(plistPath)) {
      try {
        execLaunchctl(["unload", plistPath], { stdio: "ignore" });
      } catch (unloadErr) {
        if (!unloadErr) throw err;
      }
    }
  }
}

export function runInstaller(
  argv,
  {
    homeDir = homedir(),
    nodeBin = process.execPath,
    uid = process.getuid?.(),
    execLaunchctl = (args, options) => execFileSync("launchctl", args, options),
    write = (line) => process.stdout.write(line),
  } = {}
) {
  const opts = parseInstallerArgs(argv);
  const agentsDir = join(homeDir, "Library", "LaunchAgents");
  const logsDir = join(homeDir, "Library", "Logs", "mbe-routines");

  if (opts.uninstall) {
    if (!existsSync(agentsDir)) return 0;
    const files = readdirSync(agentsDir).filter(
      (f) => f.startsWith(LABEL_PREFIX) && f.endsWith(".plist")
    );
    for (const file of files) {
      const label = file.replace(/\.plist$/, "");
      const plistPath = join(agentsDir, file);
      if (opts.dryRun) {
        write(`[dry-run] would uninstall ${plistPath}\n`);
      } else {
        if (uid !== undefined) bootoutIfLoaded(uid, label, plistPath, execLaunchctl);
        rmSync(plistPath, { force: true });
        write(`uninstalled ${label}\n`);
      }
    }
    return 0;
  }

  const allRoutines = loadAllRoutines(opts.repoRoot);
  const selected = selectRoutines(allRoutines, opts);
  const pathEnv = buildPathEnv(homeDir);

  if (!opts.dryRun) {
    mkdirSync(agentsDir, { recursive: true });
    mkdirSync(logsDir, { recursive: true });
  }

  for (const routine of selected) {
    const label = `${LABEL_PREFIX}${routine.name}`;
    const plistPath = join(agentsDir, `${label}.plist`);
    const xml = buildLaunchdPlist({
      name: routine.name,
      cron: routine.cron,
      agent: opts.agent,
      nodeBin,
      repoRoot: opts.repoRoot,
      homeDir,
      pathEnv,
    });

    if (opts.dryRun) {
      write(`[dry-run] ${label} (${routine.cadence ?? routine.cron}) -> ${plistPath}\n`);
      continue;
    }

    if (uid !== undefined) bootoutIfLoaded(uid, label, plistPath, execLaunchctl);
    writeFileSync(plistPath, xml, "utf8");
    if (uid !== undefined) {
      execLaunchctl(["bootstrap", `gui/${uid}`, plistPath], { stdio: "inherit" });
    }
    write(`installed ${label} (${routine.cadence ?? routine.cron})\n`);
  }

  write(
    `${opts.dryRun ? "[dry-run] " : ""}${selected.length} routine(s) configured for agent=${opts.agent} (profile=${opts.profile}).\n`
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(runInstaller(process.argv.slice(2)));
  } catch (err) {
    console.error(`install-launchd: ${err.message}`);
    process.exit(2);
  }
}
