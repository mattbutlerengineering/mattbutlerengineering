/**
 * End-to-end regression test for #5885: `/implement-queue` worker spend is
 * attributed by the `agentCost` sensor.
 *
 * Queue workers are Claude Code Agent-tool subagents — they never enter
 * `@mbe/agent-core`, so `recordSpend` (and `.claude/agent-spend/sessions.jsonl`)
 * can never see them. #3695, #4618, #5627 and #5696 each looked at the empty
 * sink in isolation; this test instead runs the orchestrator's real call path:
 *
 *   1. the exact command that `.claude/implement-queue.md` § "telemetry"
 *      (the queue profile hook) tells the orchestrator to run, with its
 *      placeholders filled, executed by `node` in a temp repo root;
 *   2. the registry's `agentCost` sensor, reading that temp root.
 *
 * If the profile command stops recording usage, the writer moves, or the
 * sensor stops reading queue telemetry, this goes red.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { SENSORS } from "../sensors-registry.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SKILL_PATH = join(REPO_ROOT, ".claude", "implement-queue.md");

/** The first ```bash block under the profile's "telemetry" hook heading. */
function extractTelemetryCommand() {
  const skill = readFileSync(SKILL_PATH, "utf-8");
  const section = skill.split("\n## telemetry\n")[1];
  if (!section) throw new Error("implement-queue.md has no 'telemetry' hook section");
  const match = section.match(/```bash\n([\s\S]*?)\n```/);
  if (!match) throw new Error("'telemetry' hook has no bash command");
  return match[1];
}

/** The one line of the hook's block that records the row. */
function extractRecordCommand() {
  return extractTelemetryCommand()
    .split("\n")
    .find((line) => line.includes("record-queue-telemetry.mjs"));
}

// The values the orchestrator has after a worker completes: the Agent tool's
// completion <usage> block carries total tokens, tool uses and duration, never
// a dollar cost.
const PLACEHOLDERS = {
  "<N[,N]>": "2747",
  "<PR|none>": "9999",
  "<tier>": "sonnet",
  "<verdict>": "pass",
  "<a,b>": "feature,ready",
  "<claimed ISO 8601>": new Date(Date.now() - 60_000).toISOString(),
  "<usage block, verbatim>": "total_tokens: 123456\ntool_uses: 42\nduration_ms: 60000",
};

/** argv for `node`, from the one-line command with single-quoted values. */
function commandArgs(command) {
  const filled = Object.entries(PLACEHOLDERS).reduce(
    (text, [placeholder, value]) => text.replace(placeholder, value),
    command
  );
  const [program, ...args] = filled.match(/'[^']*'|\S+/g);
  expect(program).toBe("node");
  return args.map((arg) => arg.replace(/^'|'$/g, ""));
}

describe("queue worker spend attribution (#5885)", () => {
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "queue-spend-attribution-"));
    // The writer resolves its sink from its own location (metrics-store's
    // DEFAULT_ROOT), so copying the modules makes the unmodified command
    // write into this temp root instead of the real repo.
    mkdirSync(join(root, "scripts"));
    mkdirSync(join(root, ".metrics-data"));
    for (const f of [
      "record-queue-telemetry.mjs",
      "queue-telemetry-store.mjs",
      "metrics-store.mjs",
    ]) {
      copyFileSync(join(REPO_ROOT, "scripts", f), join(root, "scripts", f));
    }
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("a row written by the profile command is attributed by the agentCost sensor", () => {
    execFileSync(process.execPath, commandArgs(extractRecordCommand()), {
      cwd: root,
      stdio: "pipe",
    });
    expect(existsSync(join(root, ".metrics-data", "queue-telemetry.jsonl"))).toBe(true);

    const sensor = SENSORS.find((s) => s.id === "agentCost");
    const data = sensor.collect({ root, now: new Date() });

    expect(data.available).toBe(true);
    expect(data.queue).toMatchObject({
      sessions_7d: 1,
      tokens_7d: 123456,
      // Unknown cost stays unknown — never estimated from tokens.
      cost_7d_usd: null,
    });
    // Queue rows never land in the agent-core sink, so no double count.
    expect(data.sessions_7d).toBe(0);
    expect(sensor.format(data, "agentCost")).toContain("1 queue worker");
  });

  it("pulls before and pushes after each recorded row", () => {
    const scripts = extractTelemetryCommand()
      .split("\n")
      .map((line) => line.match(/^node scripts\/(\S+\.mjs)(?: (pull|push))?/)?.slice(1));
    expect(scripts).toEqual([
      ["metrics-data.mjs", "pull"],
      ["record-queue-telemetry.mjs", undefined],
      ["metrics-data.mjs", "push"],
    ]);
  });
});
