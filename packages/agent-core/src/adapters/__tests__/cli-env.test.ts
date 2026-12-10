import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("node:child_process", () => ({
  execFile: vi.fn(),
}));

import { execFile } from "node:child_process";
import { ClaudeCliAdapter } from "../claude-cli-adapter.js";
import { GrokCliAdapter } from "../grok-adapter.js";
import { OmpCliAdapter } from "../omp-adapter.js";
import { OpenCodeAdapter } from "../opencode-adapter.js";
import type { CliAdapterBase } from "../cli-adapter-base.js";

const PARENT_ONLY = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "AUTOMATION_PAT",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "DATABASE_URL",
  "NPM_TOKEN",
  "NODE_AUTH_TOKEN",
  "SSH_AUTH_SOCK",
  "SENTRY_ACCESS_TOKEN",
  "PULUMI_CONFIG_PASSPHRASE",
  "LANGFUSE_SECRET_KEY",
  "CLAUDE_CODE_MESSAGING_TOKEN",
];

const TOOLCHAIN = ["PATH", "HOME", "USER", "LC_ALL", "XDG_CONFIG_HOME", "HTTPS_PROXY", "CI"];

/** Runs a dispatch and returns the env the CLI binary was spawned with. */
async function spawnedEnv(adapter: CliAdapterBase): Promise<NodeJS.ProcessEnv> {
  let env: NodeJS.ProcessEnv | undefined;
  vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
    const callback = args[args.length - 1] as (err: null, result: object) => void;
    if (args[0] === adapter.cliBinary) env = (args[2] as { env?: NodeJS.ProcessEnv }).env;
    callback(null, { stdout: "", stderr: "" });
    return {} as ReturnType<typeof execFile>;
  }) as typeof execFile);

  await adapter.dispatch({
    taskDescription: "task",
    worktreePath: "/tmp/worktree",
    repoPath: "/tmp/repo",
    baseBranch: "main",
  });

  // Undefined would mean the child inherits the whole parent environment.
  expect(env).toBeDefined();
  return env!;
}

describe("CLI subprocess environment", () => {
  beforeEach(() => {
    for (const name of [...PARENT_ONLY, ...TOOLCHAIN]) vi.stubEnv(name, `value-of-${name}`);
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["claude-cli", new ClaudeCliAdapter()],
    ["opencode", new OpenCodeAdapter()],
    ["grok", new GrokCliAdapter()],
    ["omp", new OmpCliAdapter()],
  ])("%s gets the toolchain variables and none of the parent's other secrets", async (_, cli) => {
    const env = await spawnedEnv(cli);

    for (const name of TOOLCHAIN) expect(env[name]).toBe(`value-of-${name}`);
    for (const name of PARENT_ONLY) expect(env).not.toHaveProperty(name);
  });

  it.each([
    [
      "claude-cli",
      new ClaudeCliAdapter(),
      ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"],
      ["OPENAI_API_KEY", "XAI_API_KEY"],
    ],
    [
      "opencode",
      new OpenCodeAdapter(),
      ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENCODE_CONFIG"],
      ["CLAUDE_CODE_OAUTH_TOKEN"],
    ],
    [
      "grok",
      new GrokCliAdapter(),
      ["XAI_API_KEY", "GROK_CODE_XAI_API_KEY", "GROK_HOME"],
      ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"],
    ],
    [
      "omp",
      new OmpCliAdapter(),
      ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "PI_CODING_AGENT_DIR"],
      ["CLAUDE_CODE_OAUTH_TOKEN"],
    ],
  ])("%s gets its own auth variables only", async (_, cli, kept, dropped) => {
    for (const name of [...kept, ...dropped]) vi.stubEnv(name, `value-of-${name}`);

    const env = await spawnedEnv(cli);

    for (const name of kept) expect(env[name]).toBe(`value-of-${name}`);
    for (const name of dropped) expect(env).not.toHaveProperty(name);
  });
});
