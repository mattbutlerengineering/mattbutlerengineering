import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { HookCallbackMatcher, PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import {
  BLOCKED_TOOLS,
  isBashCommandBlocked,
  normalizeBashCommand as normalizeBashCommandShared,
} from "./gen-permissions.js";

export { normalizeBashCommandShared as normalizeBashCommand };

/** Tools that change a file, and so are confined to the worktree. */
const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "NotebookEdit"]);

/**
 * Resolve symlinks in the part of `path` that exists, so a link out of the
 * worktree is caught and a linked worktree path (macOS `/tmp`) still matches.
 */
function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(canonicalPath(parent), basename(path));
  }
}

function isPathWithinWorktree(filePath: string, worktreePath: string): boolean {
  const worktree = canonicalPath(resolve(worktreePath));
  const file = canonicalPath(resolve(worktree, filePath));
  return file === worktree || file.startsWith(worktree + "/");
}

export function createToolPermissionHandler(worktreePath: string) {
  return async (toolName: string, input: Record<string, unknown>): Promise<PermissionResult> => {
    // Block explicitly disallowed tools
    if (BLOCKED_TOOLS.has(toolName)) {
      return {
        behavior: "deny",
        message: `Tool "${toolName}" is not allowed in agent sessions`,
      };
    }

    // Check bash commands against blocked patterns
    if (toolName === "Bash") {
      const command = input.command as string | undefined;
      if (command) {
        const blockReason = isBashCommandBlocked(command);
        if (blockReason) {
          return { behavior: "deny", message: blockReason };
        }
      }
    }

    // Block file writes outside the worktree (resolve to prevent path traversal)
    if (FILE_WRITE_TOOLS.has(toolName)) {
      const filePath = (input.file_path ?? input.filePath ?? input.notebook_path) as
        string | undefined;
      if (filePath && !isPathWithinWorktree(filePath, worktreePath)) {
        return {
          behavior: "deny",
          message: `File operations are restricted to the worktree: ${worktreePath}`,
        };
      }
    }

    return { behavior: "allow", updatedInput: input };
  };
}

/**
 * The same checks as a PreToolUse hook. The SDK approves `allowedTools` entries
 * (and some calls under `acceptEdits`) without asking `canUseTool`; a PreToolUse
 * hook runs for every tool call, including a subagent's.
 */
export function createPreToolUseGuard(worktreePath: string): HookCallbackMatcher {
  const checkPermission = createToolPermissionHandler(worktreePath);
  return {
    // A guard that throws must not let the call through.
    onFailure: "block",
    hooks: [
      async (input) => {
        if (input.hook_event_name !== "PreToolUse") return {};
        const result = await checkPermission(
          input.tool_name,
          input.tool_input as Record<string, unknown>
        );
        // No "allow" decision: that would skip the SDK's own permission rules.
        if (result.behavior !== "deny") return {};
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: result.message,
          },
        };
      },
    ],
  };
}
