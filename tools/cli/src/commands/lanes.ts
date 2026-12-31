import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Command } from "commander";
import { findMonorepoRoot } from "../monorepo-root.js";
import {
  AGENT_KIND_ARGS,
  renderLanePrompt,
  renderResumePrompt,
  resolveSelectedLanes,
} from "./lanes-config.js";
import type { AgentKind, LaneDefinition, LaneId } from "./lanes-config.js";

export interface ExecResult {
  status: number;
  stdout: string;
  stderr: string;
}

export interface LanesDeps {
  exec: (cmd: string, args: readonly string[], options?: { cwd?: string }) => ExecResult;
  existsSync: (path: string) => boolean;
  sleep: (ms: number) => Promise<void>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: () => string;
}

interface HerdrAgent {
  name: string;
  pane_id: string;
  workspace_id: string;
  agent_status: string;
  cwd?: string;
}

interface LaneStatusRow {
  agent: string;
  pane: string;
  state: string;
  branch: string;
  worktree: string;
  openPrs: number;
  mergedPrs: number;
}

interface LanesStartSummary {
  dryRun: boolean;
  started: LaneId[];
  skipped: LaneId[];
  blocked: Array<{ id: LaneId; reason: string }>;
}

interface LanesResumeSummary {
  resumed: LaneId[];
  skipped: Array<{ id: LaneId; reason: string }>;
}

interface LanesStopSummary {
  stopped: LaneId[];
  skipped: LaneId[];
}

const VALID_KINDS: readonly AgentKind[] = ["agy", "claude", "codex"];
const ACTIVE_TIMER_PATTERNS: readonly RegExp[] = [
  /scheduled a \d+[smh]/i,
  /waiting for timer/i,
  /waiting for completion/i,
  /waiting for the \d+[smh] timer/i,
  /background task/i,
  /task-\d+/i,
  /\bsleep \d+/i,
];
const BLOCKED_PROMPT_PATTERNS: readonly RegExp[] = [
  /trust this folder/i,
  /trust this directory/i,
  /trust this workspace/i,
  /trust folder/i,
  /do you trust/i,
  /sign in/i,
  /log in/i,
  /authentication required/i,
  /billing/i,
  /quota exceeded/i,
  /rate limit/i,
  /press enter to continue/i,
  /approve/i,
  /confirm/i,
];

function defaultExec(cmd: string, args: readonly string[], options?: { cwd?: string }): ExecResult {
  try {
    const stdout = execFileSync(cmd, [...args], {
      cwd: options?.cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    const e = err as { status?: number | null; stdout?: string | Buffer; stderr?: string | Buffer };
    return {
      status: typeof e.status === "number" ? e.status : 1,
      stdout: typeof e.stdout === "string" ? e.stdout : (e.stdout?.toString("utf8") ?? ""),
      stderr: typeof e.stderr === "string" ? e.stderr : (e.stderr?.toString("utf8") ?? ""),
    };
  }
}

function defaultDeps(): LanesDeps {
  return {
    exec: defaultExec,
    existsSync,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
    cwd: () => process.cwd(),
  };
}

function resolveDeps(overrides?: Partial<LanesDeps>): LanesDeps {
  return { ...defaultDeps(), ...overrides };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseAgentList(stdout: string): HerdrAgent[] {
  const parsed = asRecord(parseJson(stdout));
  const result = asRecord(parsed?.result);
  const list = result?.agents;
  if (!Array.isArray(list)) return [];
  const agents: HerdrAgent[] = [];
  for (const item of list) {
    const rec = asRecord(item);
    if (!rec) continue;
    const name = typeof rec.name === "string" ? rec.name : "";
    const paneId = typeof rec.pane_id === "string" ? rec.pane_id : "";
    const workspaceId = typeof rec.workspace_id === "string" ? rec.workspace_id : "";
    const agentStatus = typeof rec.agent_status === "string" ? rec.agent_status : "unknown";
    if (!name || !paneId) continue;
    agents.push({
      name,
      pane_id: paneId,
      workspace_id: workspaceId,
      agent_status: agentStatus,
      cwd: typeof rec.cwd === "string" ? rec.cwd : undefined,
    });
  }
  return agents;
}

function parseCreatedPaneId(stdout: string): string | null {
  const parsed = asRecord(parseJson(stdout));
  const result = asRecord(parsed?.result);
  const rootPane = asRecord(result?.root_pane);
  return typeof rootPane?.pane_id === "string" ? rootPane.pane_id : null;
}

function resolveRepoRoot(deps: LanesDeps): string {
  const cwd = deps.cwd();
  const commonDir = deps.exec("git", ["rev-parse", "--git-common-dir"], { cwd });
  if (commonDir.status === 0) {
    const trimmed = commonDir.stdout.trim();
    if (trimmed) {
      return dirname(resolve(cwd, trimmed));
    }
  }
  return findMonorepoRoot(cwd);
}

function utcTimestampSlug(): string {
  const iso = new Date().toISOString();
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}`;
}

function readVisiblePaneText(deps: LanesDeps, target: string, paneId: string): string {
  const agentRead = deps.exec("herdr", [
    "agent",
    "read",
    target,
    "--source",
    "visible",
    "--lines",
    "40",
  ]);
  if (agentRead.status === 0 && agentRead.stdout.trim()) return agentRead.stdout;
  const paneRead = deps.exec("herdr", [
    "pane",
    "read",
    paneId,
    "--source",
    "visible",
    "--lines",
    "40",
  ]);
  return paneRead.status === 0 ? paneRead.stdout : "";
}

function listHerdrAgents(deps: LanesDeps): HerdrAgent[] {
  const res = deps.exec("herdr", ["agent", "list"]);
  if (res.status !== 0) {
    throw new Error(
      `Herdr is unreachable (herdr agent list failed): ${res.stderr.trim() || res.stdout.trim()}`
    );
  }
  return parseAgentList(res.stdout);
}

function validateKind(kindRaw?: string): AgentKind {
  const kind = (kindRaw ?? "agy").trim();
  if ((VALID_KINDS as readonly string[]).includes(kind)) {
    return kind as AgentKind;
  }
  throw new Error(`Unsupported agent kind "${kind}". Expected one of: ${VALID_KINDS.join(", ")}`);
}

function validateStaggerMs(staggerRaw: number | string | undefined, dryRun: boolean): number {
  if (dryRun) return 0;
  if (staggerRaw === undefined) return 60_000;
  const value = typeof staggerRaw === "number" ? staggerRaw : Number(staggerRaw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `Invalid --stagger-ms value "${String(staggerRaw)}". Expected a non-negative integer.`
    );
  }
  return value;
}

export function hasActiveTimerOrBackgroundTask(paneText: string): boolean {
  return ACTIVE_TIMER_PATTERNS.some((pattern) => pattern.test(paneText));
}

export function extractBlockedPromptNotice(paneText: string): string | null {
  const trimmed = paneText.trim();
  if (!trimmed) return null;
  return BLOCKED_PROMPT_PATTERNS.some((pattern) => pattern.test(trimmed)) ? trimmed : null;
}

function readGitBranchAndDirty(
  deps: LanesDeps,
  worktreePath: string
): { branch: string; dirty: boolean } {
  const branchRes = deps.exec("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: worktreePath });
  const branch = branchRes.status === 0 ? branchRes.stdout.trim() || "-" : "-";
  const statusRes = deps.exec("git", ["status", "--porcelain"], { cwd: worktreePath });
  const dirty = statusRes.status === 0 && statusRes.stdout.trim().length > 0;
  return { branch, dirty };
}

function countPrsByLane(deps: LanesDeps, state: "open" | "merged"): Map<string, number> {
  const counts = new Map<string, number>();
  const res = deps.exec("gh", [
    "pr",
    "list",
    "--state",
    state,
    // Filtered by GitHub: the repo's newest PRs rarely include a lane's.
    "--search",
    "head:lane/",
    "--limit",
    "1000", // the most a GitHub search returns
    "--json",
    "number,headRefName",
  ]);
  if (res.status !== 0) return counts;
  const parsed = parseJson(res.stdout);
  if (!Array.isArray(parsed)) return counts;
  for (const item of parsed) {
    const rec = asRecord(item);
    const ref = typeof rec?.headRefName === "string" ? rec.headRefName : "";
    const match = /^lane\/([a-z-]+)-\d/.exec(ref);
    const shortName = match?.[1];
    if (!shortName) continue;
    counts.set(shortName, (counts.get(shortName) ?? 0) + 1);
  }
  return counts;
}

function formatTable(rows: readonly LaneStatusRow[]): string {
  const headers = ["AGENT", "PANE", "STATE", "BRANCH", "WORKTREE", "OPEN PRS", "MERGED PRS"];
  const body = rows.map((r) => [
    r.agent,
    r.pane,
    r.state,
    r.branch,
    r.worktree,
    String(r.openPrs),
    String(r.mergedPrs),
  ]);
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...body.map((row) => row[i]?.length ?? 0))
  );
  const fmt = (cols: string[]) => cols.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ");
  return [fmt(headers), ...body.map(fmt)].join("\n");
}

function worktreePathForLane(repoRoot: string, lane: LaneDefinition): string {
  return join(repoRoot, "overnight-worktrees", lane.id);
}

export async function lanesStart(
  options: { kind?: string; lanes?: string; staggerMs?: number; dryRun?: boolean },
  overrides?: Partial<LanesDeps>
): Promise<LanesStartSummary> {
  const deps = resolveDeps(overrides);
  const dryRun = options.dryRun === true;
  const kind = validateKind(options.kind);
  const staggerMs = validateStaggerMs(options.staggerMs, dryRun);
  const selected = resolveSelectedLanes(options.lanes);
  const repoRoot = resolveRepoRoot(deps);
  const branchStamp = utcTimestampSlug();

  if (dryRun) {
    const planned: LaneId[] = [];
    for (const lane of selected) {
      const worktreePath = worktreePathForLane(repoRoot, lane);
      const branchName = `lane/${lane.shortName}-${branchStamp}`;
      deps.stdout(`[dry-run] ${lane.id} (${lane.label})\n`);
      if (!deps.existsSync(worktreePath)) {
        deps.stdout(`  git worktree add -b ${branchName} ${worktreePath} origin/main\n`);
        deps.stdout(`  pnpm bootstrap:worktree (cwd: ${worktreePath})\n`);
      }
      deps.stdout(
        `  herdr workspace create --cwd ${worktreePath} --label "${lane.label}" --no-focus\n`
      );
      deps.stdout(
        `  herdr agent start ${lane.id} --kind ${kind} --pane <pane_id> -- ${AGENT_KIND_ARGS[kind].join(" ")}\n`
      );
      deps.stdout(`  herdr agent prompt ${lane.id} <rendered prompt>\n`);
      planned.push(lane.id);
    }
    return { dryRun: true, started: planned, skipped: [], blocked: [] };
  }

  const wsRes = deps.exec("herdr", ["workspace", "list"]);
  if (wsRes.status !== 0) {
    throw new Error(
      `Herdr is unreachable (herdr workspace list failed): ${wsRes.stderr.trim() || wsRes.stdout.trim()}`
    );
  }
  const existingAgents = new Map(listHerdrAgents(deps).map((a) => [a.name, a]));

  const started: Array<{ lane: LaneDefinition; worktreePath: string }> = [];
  const skipped: LaneId[] = [];
  const blocked: Array<{ id: LaneId; reason: string }> = [];
  let fetchedMain = false;

  const toLaunch = selected.filter((lane) => {
    if (existingAgents.has(lane.id)) {
      deps.stdout(`Skipping ${lane.id}: already running in Herdr.\n`);
      skipped.push(lane.id);
      return false;
    }
    return true;
  });

  for (let i = 0; i < toLaunch.length; i += 1) {
    const lane = toLaunch[i];
    if (!lane) continue;
    const worktreePath = worktreePathForLane(repoRoot, lane);

    if (!deps.existsSync(worktreePath)) {
      if (!fetchedMain) {
        const fetchRes = deps.exec("git", ["fetch", "origin", "main"], { cwd: repoRoot });
        if (fetchRes.status !== 0) {
          throw new Error(`git fetch origin main failed: ${fetchRes.stderr.trim()}`);
        }
        fetchedMain = true;
      }
      const branchName = `lane/${lane.shortName}-${branchStamp}`;
      const addRes = deps.exec(
        "git",
        ["worktree", "add", "-b", branchName, worktreePath, "origin/main"],
        {
          cwd: repoRoot,
        }
      );
      if (addRes.status !== 0) {
        blocked.push({ id: lane.id, reason: `git worktree add failed: ${addRes.stderr.trim()}` });
        continue;
      }
      const bootRes = deps.exec("pnpm", ["bootstrap:worktree"], { cwd: worktreePath });
      if (bootRes.status !== 0) {
        blocked.push({
          id: lane.id,
          reason: `bootstrap:worktree failed: ${bootRes.stderr.trim()}`,
        });
        continue;
      }
    }

    const createRes = deps.exec("herdr", [
      "workspace",
      "create",
      "--cwd",
      worktreePath,
      "--label",
      lane.label,
      "--no-focus",
    ]);
    const paneId = createRes.status === 0 ? parseCreatedPaneId(createRes.stdout) : null;
    if (!paneId) {
      blocked.push({
        id: lane.id,
        reason: `herdr workspace create failed: ${createRes.stderr.trim() || createRes.stdout.trim()}`,
      });
      continue;
    }

    const startRes = deps.exec("herdr", [
      "agent",
      "start",
      lane.id,
      "--kind",
      kind,
      "--pane",
      paneId,
      "--",
      ...AGENT_KIND_ARGS[kind],
    ]);

    if (startRes.status !== 0) {
      const visible = readVisiblePaneText(deps, lane.id, paneId);
      const notice = extractBlockedPromptNotice(visible);
      const screen = notice ?? visible.trim();
      deps.stderr(
        `[${lane.id}] startup blocked or failed on pane ${paneId}; manual action required.\n${screen ? `${screen}\n` : ""}`
      );
      blocked.push({
        id: lane.id,
        reason: screen || startRes.stderr.trim() || "agent start exited non-zero",
      });
      continue;
    }

    started.push({ lane, worktreePath });
    if (staggerMs > 0 && i < toLaunch.length - 1) {
      await deps.sleep(staggerMs);
    }
  }

  await Promise.all(
    started.map(async ({ lane, worktreePath }) => {
      const prompt = renderLanePrompt(lane, { repoRoot, worktreePath });
      const promptRes = deps.exec("herdr", ["agent", "prompt", lane.id, prompt]);
      if (promptRes.status !== 0) {
        blocked.push({
          id: lane.id,
          reason: `herdr agent prompt failed: ${promptRes.stderr.trim() || promptRes.stdout.trim()}`,
        });
      }
    })
  );

  const blockedIds = new Set(blocked.map((entry) => entry.id));
  return {
    dryRun: false,
    started: started.map((entry) => entry.lane.id).filter((id) => !blockedIds.has(id)),
    skipped,
    blocked,
  };
}

export async function lanesStatus(
  options: { lanes?: string },
  overrides?: Partial<LanesDeps>
): Promise<LaneStatusRow[]> {
  const deps = resolveDeps(overrides);
  const selected = resolveSelectedLanes(options.lanes);
  const repoRoot = resolveRepoRoot(deps);
  const agents = new Map(listHerdrAgents(deps).map((a) => [a.name, a]));
  const openPrCounts = countPrsByLane(deps, "open");
  const mergedPrCounts = countPrsByLane(deps, "merged");

  const rows: LaneStatusRow[] = selected.map((lane) => {
    const agent = agents.get(lane.id);
    const worktreePath = agent?.cwd ?? worktreePathForLane(repoRoot, lane);
    const exists = deps.existsSync(worktreePath);
    const gitInfo = exists
      ? readGitBranchAndDirty(deps, worktreePath)
      : { branch: "-", dirty: false };

    let state = agent?.agent_status ?? "stopped";
    if (agent && (agent.agent_status === "done" || agent.agent_status === "idle")) {
      const visible = readVisiblePaneText(deps, lane.id, agent.pane_id);
      state = hasActiveTimerOrBackgroundTask(visible)
        ? `${agent.agent_status} (timer)`
        : `${agent.agent_status} (drained)`;
    }

    return {
      agent: lane.id,
      pane: agent?.pane_id ?? "-",
      state,
      branch: gitInfo.branch,
      worktree: !exists ? "missing" : gitInfo.dirty ? "dirty" : "clean",
      openPrs: openPrCounts.get(lane.shortName) ?? 0,
      mergedPrs: mergedPrCounts.get(lane.shortName) ?? 0,
    };
  });

  deps.stdout(`${formatTable(rows)}\n`);

  const humanRes = deps.exec("gh", [
    "issue",
    "list",
    "--state",
    "open",
    "--label",
    "ready-for-human",
    "--limit",
    "20",
    "--json",
    "number,title",
  ]);
  if (humanRes.status === 0) {
    const parsed = parseJson(humanRes.stdout);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const summary = parsed
        .map((item) => {
          const rec = asRecord(item);
          return typeof rec?.number === "number" ? `#${rec.number}` : "";
        })
        .filter(Boolean)
        .join(", ");
      deps.stdout(`ready-for-human (${parsed.length}): ${summary}\n`);
    } else {
      deps.stdout("ready-for-human: none\n");
    }
  }

  return rows;
}

export async function lanesResume(
  options: { lanes?: string },
  overrides?: Partial<LanesDeps>
): Promise<LanesResumeSummary> {
  const deps = resolveDeps(overrides);
  const selected = resolveSelectedLanes(options.lanes);
  const repoRoot = resolveRepoRoot(deps);
  const agents = new Map(listHerdrAgents(deps).map((a) => [a.name, a]));

  const resumed: LaneId[] = [];
  const skipped: Array<{ id: LaneId; reason: string }> = [];

  for (const lane of selected) {
    const agent = agents.get(lane.id);
    if (!agent) {
      skipped.push({ id: lane.id, reason: "not running" });
      continue;
    }
    if (agent.agent_status !== "done" && agent.agent_status !== "idle") {
      skipped.push({ id: lane.id, reason: `state is ${agent.agent_status}` });
      continue;
    }
    const worktreePath = agent.cwd ?? worktreePathForLane(repoRoot, lane);
    if (deps.existsSync(worktreePath) && readGitBranchAndDirty(deps, worktreePath).dirty) {
      skipped.push({ id: lane.id, reason: "worktree is dirty" });
      continue;
    }
    const visible = readVisiblePaneText(deps, lane.id, agent.pane_id);
    if (hasActiveTimerOrBackgroundTask(visible)) {
      skipped.push({ id: lane.id, reason: "active timer or background task" });
      continue;
    }

    const promptRes = deps.exec("herdr", ["agent", "prompt", lane.id, renderResumePrompt(lane)]);
    if (promptRes.status !== 0) {
      skipped.push({ id: lane.id, reason: promptRes.stderr.trim() || "prompt failed" });
      continue;
    }
    resumed.push(lane.id);
  }

  deps.stdout(
    `Resumed ${resumed.length} lane(s)${resumed.length > 0 ? `: ${resumed.join(", ")}` : ""}; skipped ${skipped.length}.\n`
  );
  return { resumed, skipped };
}

export async function lanesStop(
  options: { lanes?: string; closeWorkspaces?: boolean },
  overrides?: Partial<LanesDeps>
): Promise<LanesStopSummary> {
  const deps = resolveDeps(overrides);
  const selected = resolveSelectedLanes(options.lanes);
  const agents = new Map(listHerdrAgents(deps).map((a) => [a.name, a]));

  const stopped: LaneId[] = [];
  const skipped: LaneId[] = [];

  for (const lane of selected) {
    const agent = agents.get(lane.id);
    if (!agent) {
      skipped.push(lane.id);
      continue;
    }
    const res =
      options.closeWorkspaces && agent.workspace_id
        ? deps.exec("herdr", ["workspace", "close", agent.workspace_id])
        : deps.exec("herdr", ["pane", "close", agent.pane_id]);
    if (res.status === 0) {
      stopped.push(lane.id);
    } else {
      deps.stderr(`[${lane.id}] stop failed: ${res.stderr.trim() || res.stdout.trim()}\n`);
      skipped.push(lane.id);
    }
  }

  deps.stdout(
    `Stopped ${stopped.length} lane(s)${stopped.length > 0 ? `: ${stopped.join(", ")}` : ""}; skipped ${skipped.length}.\n`
  );
  return { stopped, skipped };
}

export const lanesCommand = new Command("lanes").description(
  "Launch, monitor, resume, and stop the 6 parallel Herdr improvement lanes"
);

lanesCommand
  .command("start")
  .description("Launch missing parallel Herdr improvement lanes")
  .option("--kind <kind>", "Agent kind (agy|claude|codex)", "agy")
  .option("--lanes <csv>", "Comma-separated lane IDs or short names")
  .option("--stagger-ms <ms>", "Delay between starting lanes in milliseconds", "60000")
  .option("--dry-run", "Print planned commands without side effects", false)
  .action(async (opts: { kind?: string; lanes?: string; staggerMs?: string; dryRun?: boolean }) => {
    const summary = await lanesStart({
      kind: opts.kind,
      lanes: opts.lanes,
      staggerMs: opts.staggerMs === undefined ? undefined : Number(opts.staggerMs),
      dryRun: opts.dryRun,
    });
    if (summary.blocked.length > 0) {
      process.exitCode = 1;
    }
  });

lanesCommand
  .command("status")
  .description("Show live status table for the 6 parallel Herdr lanes")
  .option("--lanes <csv>", "Comma-separated lane IDs or short names")
  .action(async (opts: { lanes?: string }) => {
    await lanesStatus({ lanes: opts.lanes });
  });

lanesCommand
  .command("resume")
  .description("Re-prompt clean drained lanes without touching working or timer-bound panes")
  .option("--lanes <csv>", "Comma-separated lane IDs or short names")
  .action(async (opts: { lanes?: string }) => {
    await lanesResume({ lanes: opts.lanes });
  });

lanesCommand
  .command("stop")
  .description("Stop running Herdr lane agents (optionally closing their workspaces)")
  .option("--lanes <csv>", "Comma-separated lane IDs or short names")
  .option("--close-workspaces", "Close Herdr workspaces in addition to stopping panes", false)
  .action(async (opts: { lanes?: string; closeWorkspaces?: boolean }) => {
    await lanesStop({ lanes: opts.lanes, closeWorkspaces: opts.closeWorkspaces });
  });
