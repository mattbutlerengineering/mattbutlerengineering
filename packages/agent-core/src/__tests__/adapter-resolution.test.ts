import { describe, it, expect } from "vitest";
import { resolveSessionAdapter } from "../adapter-resolution.js";
import { AgyAdapter } from "../adapters/agy-adapter.js";
import { ClaudeAdapter } from "../adapters/claude-adapter.js";
import { ClaudeCliAdapter } from "../adapters/claude-cli-adapter.js";
import { GrokCliAdapter } from "../adapters/grok-adapter.js";
import { OmpCliAdapter } from "../adapters/omp-adapter.js";
import { OpenCodeAdapter } from "../adapters/opencode-adapter.js";
import { FailoverSessionAdapter } from "../adapters/failover-session-adapter.js";

describe("resolveSessionAdapter", () => {
  it("resolves 'claude' to a ClaudeAdapter", () => {
    expect(resolveSessionAdapter("claude")).toBeInstanceOf(ClaudeAdapter);
  });

  it("resolves 'claude-cli' to a ClaudeCliAdapter — distinct from 'claude' (the SDK adapter)", () => {
    const adapter = resolveSessionAdapter("claude-cli");
    expect(adapter).toBeInstanceOf(ClaudeCliAdapter);
    expect(adapter).not.toBeInstanceOf(ClaudeAdapter);
  });

  it("resolves 'agy' to an AgyAdapter and keeps it out of auto", () => {
    expect(resolveSessionAdapter("agy")).toBeInstanceOf(AgyAdapter);
  });

  it("resolves 'omp' to an OmpCliAdapter and keeps it out of auto", () => {
    expect(resolveSessionAdapter("omp")).toBeInstanceOf(OmpCliAdapter);
  });

  it("resolves 'opencode' to an OpenCodeAdapter", () => {
    expect(resolveSessionAdapter("opencode")).toBeInstanceOf(OpenCodeAdapter);
  });

  it("resolves 'grok' to a GrokCliAdapter and keeps it out of auto", () => {
    expect(resolveSessionAdapter("grok")).toBeInstanceOf(GrokCliAdapter);
  });

  it("resolves 'auto' to a FailoverSessionAdapter cascading claude -> opencode", () => {
    const adapter = resolveSessionAdapter("auto");
    expect(adapter).toBeInstanceOf(FailoverSessionAdapter);
  });

  it("'auto' cascade tries claude first, then opencode", async () => {
    const adapter = resolveSessionAdapter("auto") as FailoverSessionAdapter;
    // Force every adapter to report unavailable so we can observe cascade
    // order via isAvailable() call sequence without invoking real CLIs.
    // Must not fall through to the real isAvailable() (env-var / `which`
    // check) — a dev machine with e.g. opencode installed locally would
    // make this adapter falsely "available" and the cascade would try to
    // run() it for real instead of exhausting the cascade.
    const order: string[] = [];
    const adapters = (
      adapter as unknown as {
        adapters: readonly { name: string; isAvailable: () => Promise<boolean> }[];
      }
    ).adapters;
    for (const a of adapters) {
      a.isAvailable = async () => {
        order.push(a.name);
        return false;
      };
    }

    await expect(
      adapter.runSession({
        taskDescription: "task",
        repoPath: "/repo",
        baseBranch: "main",
        model: "m",
        maxTurns: 1,
        maxBudgetUsd: 1,
        allowedTools: [],
        createPr: false,
      })
    ).rejects.toThrow();

    expect(order).toEqual(["claude", "opencode"]);
  });
});
