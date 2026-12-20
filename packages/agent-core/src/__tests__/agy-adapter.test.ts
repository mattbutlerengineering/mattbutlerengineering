import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("node:child_process", () => ({
  execFile: vi.fn(),
}));

import { execFile } from "node:child_process";
import type { AdapterConfig } from "../cli-adapter.js";
import { AgyAdapter } from "../adapters/agy-adapter.js";

type ExecFileCallback = (err: Error | null, result: { stdout: string; stderr: string }) => void;

function mockExecFileOnce(
  responses: Record<string, { stdout?: string; stderr?: string; error?: boolean }>
) {
  vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
    const cmd = args[0] as string;
    const cmdArgs = args[1] as string[];
    const callback = args[args.length - 1] as ExecFileCallback;
    const key = cmd === "git" && cmdArgs ? "git-status" : cmd;
    const res = responses[key] ?? { stdout: "", stderr: "" };
    if (res.error) {
      const err = new Error("command failed") as Error & { stdout: string; stderr: string };
      err.stdout = res.stdout ?? "";
      err.stderr = res.stderr ?? "";
      callback(err, { stdout: "", stderr: "" });
    } else {
      callback(null, { stdout: res.stdout ?? "", stderr: res.stderr ?? "" });
    }
    return {} as ReturnType<typeof execFile>;
  }) as typeof execFile);
}

function makeConfig(overrides: Partial<AdapterConfig> = {}): AdapterConfig {
  return {
    taskDescription: "Fix the auth bug",
    worktreePath: "/tmp/worktree-test",
    repoPath: "/tmp/repo",
    baseBranch: "main",
    ...overrides,
  };
}

describe("AgyAdapter", () => {
  let adapter: AgyAdapter;

  beforeEach(() => {
    vi.clearAllMocks();
    adapter = new AgyAdapter();
  });

  it("declares name 'agy' and cliBinary 'agy'", () => {
    expect(adapter.name).toBe("agy");
    expect(adapter.cliBinary).toBe("agy");
  });

  it("spawns agy in headless json mode and parses usage + resultText", async () => {
    const agyJson = JSON.stringify({
      conversation_id: "conv-123",
      status: "SUCCESS",
      response: "Fixed the auth bug.",
      duration_seconds: 12.4,
      num_turns: 4,
      usage: {
        input_tokens: 15000,
        output_tokens: 450,
        thinking_tokens: 120,
        cache_read_tokens: 3000,
        total_tokens: 18450,
      },
    });

    mockExecFileOnce({
      agy: { stdout: agyJson },
      "git-status": { stdout: " M src/auth.ts\n" },
    });

    const result = await adapter.dispatch(makeConfig({ model: "claude-sonnet-4-6" }));

    expect(result.success).toBe(true);
    expect(result.hasChanges).toBe(true);
    expect(result.numTurns).toBe(4);
    expect(result.tokenUsage).toEqual({ inputTokens: 18000, outputTokens: 450 });
    expect(result.costUsd).toBeUndefined();
    expect(result.resultText).toBe("Fixed the auth bug.");

    // Maps Claude SDK default model ids to agy-native Gemini default
    const firstCall = vi.mocked(execFile).mock.calls[0];
    expect(firstCall?.[0]).toBe("agy");
    expect(firstCall?.[1]).toEqual([
      "-p",
      "Fix the auth bug",
      "--output-format",
      "json",
      "--dangerously-skip-permissions",
      "--model",
      "gemini-4-neon-medium",
    ]);
  });

  it("maps opus tier to gemini-4-neon-high and preserves explicit agy model IDs", async () => {
    mockExecFileOnce({
      agy: { stdout: JSON.stringify({ status: "SUCCESS", response: "ok", num_turns: 1 }) },
    });
    await adapter.dispatch(makeConfig({ model: "claude-opus-4-6" }));
    const opusArgs = vi.mocked(execFile).mock.calls[0]![1] as string[];
    expect(opusArgs).toContain("gemini-4-neon-high");

    vi.clearAllMocks();
    mockExecFileOnce({
      agy: { stdout: JSON.stringify({ status: "SUCCESS", response: "ok", num_turns: 1 }) },
    });
    await adapter.dispatch(makeConfig({ model: "claude-sonnet-5-5-medium", timeoutMs: 120_000 }));
    const explicitArgs = vi.mocked(execFile).mock.calls[0]![1] as string[];
    expect(explicitArgs).toContain("claude-sonnet-5-5-medium");
    expect(explicitArgs).toContain("--print-timeout");
    expect(explicitArgs).toContain("120s");
  });

  it("extracts structured error from non-SUCCESS JSON output on failure", async () => {
    mockExecFileOnce({
      agy: {
        error: true,
        stdout: JSON.stringify({ status: "ERROR", error: "Quota exceeded" }),
        stderr: "",
      },
    });

    const result = await adapter.dispatch(makeConfig());
    expect(result.success).toBe(false);
    expect(result.error).toBe("Quota exceeded");
  });
});
