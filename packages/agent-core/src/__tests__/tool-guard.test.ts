import { describe, it, expect, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HookInput } from "@anthropic-ai/claude-agent-sdk";
import { createPreToolUseGuard } from "../tool-permissions.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "tool-guard-")));
const worktree = join(root, "worktree");
const linked = join(root, "linked");
mkdirSync(worktree);
symlinkSync(worktree, linked);

afterAll(() => rmSync(root, { recursive: true, force: true }));

async function decide(
  worktreePath: string,
  toolName: string,
  toolInput: Record<string, unknown>
): Promise<string> {
  const [hook] = createPreToolUseGuard(worktreePath).hooks;
  const input = {
    hook_event_name: "PreToolUse",
    session_id: "s",
    transcript_path: "t",
    cwd: worktreePath,
    tool_name: toolName,
    tool_input: toolInput,
    tool_use_id: "toolu_1",
  } as HookInput;
  const output = await hook!(input, "toolu_1", { signal: new AbortController().signal });
  const specific = (output as { hookSpecificOutput?: { permissionDecision?: string } })
    .hookSpecificOutput;
  return specific?.permissionDecision ?? "no-decision";
}

describe("createPreToolUseGuard", () => {
  it("blocks the tool call when the hook itself fails", () => {
    expect(createPreToolUseGuard(worktree).onFailure).toBe("block");
  });

  it.each([
    ["Bash", { command: "git push origin main" }],
    ["WebFetch", { url: "https://example.com" }],
    ["Write", { file_path: join(root, "outside.txt") }],
    ["Edit", { file_path: `${worktree}/../outside.txt` }],
    ["Write", { file_path: "../outside.txt" }],
    ["NotebookEdit", { notebook_path: join(root, "outside.ipynb") }],
  ])("denies %s %o", async (toolName, input) => {
    expect(await decide(worktree, toolName, input)).toBe("deny");
  });

  // Never "allow": that would skip the binary's own permission rules.
  it.each([
    ["Bash", { command: "pnpm test" }],
    ["Write", { file_path: join(worktree, "src/new/file.ts") }],
    ["Edit", { file_path: "src/file.ts" }],
    ["NotebookEdit", { notebook_path: join(worktree, "a.ipynb") }],
    ["Read", { file_path: "/etc/hosts" }],
  ])("leaves %s %o to the normal permission flow", async (toolName, input) => {
    expect(await decide(worktree, toolName, input)).toBe("no-decision");
  });

  // The binary reports resolved paths (macOS /tmp is a link to /private/tmp).
  it("accepts a resolved path when the worktree was given through a symlink", async () => {
    const input = { file_path: join(worktree, "file.ts") };
    expect(await decide(linked, "Write", input)).toBe("no-decision");
  });

  it("denies a write through a symlink that leaves the worktree", async () => {
    symlinkSync(root, join(worktree, "escape"));
    const input = { file_path: join(worktree, "escape", "outside.txt") };
    expect(await decide(worktree, "Write", input)).toBe("deny");
  });
});
