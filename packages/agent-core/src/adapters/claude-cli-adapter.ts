/**
 * ClaudeCliAdapter — spawns the `claude` CLI as a subprocess in an isolated
 * worktree, authenticating against a Claude subscription instead of
 * `ANTHROPIC_API_KEY` (#3585, Option A).
 *
 * Distinct from `ClaudeAdapter` (`name: "claude"`), which drives the Claude
 * Agent SDK directly and requires `ANTHROPIC_API_KEY`. This adapter is
 * explicitly selectable only (`--adapter claude-cli`) — it is NOT part of
 * the `auto` failover cascade (ADR-017: claude → opencode), so
 * enabling it never changes what `auto` resolves to in an environment that
 * already works. See adapter-resolution.ts for the cascade definition.
 */

import { CliAdapterBase } from "./cli-adapter-base.js";
import type { AdapterConfig } from "../cli-adapter.js";
import {
  parseClaudeCliUsage,
  extractClaudeCliError,
  extractClaudeCliResultText,
  extractClaudeCliDenials,
  type CliUsage,
} from "./cli-usage-parser.js";
import { CLAUDE_AUTH_ENV, type EnvAllowlist } from "./cli-env.js";

/**
 * Tools granted when running as root (#11776). The `claude` CLI refuses
 * `bypassPermissions` for uid 0 and ignores `.claude/settings.json` allow
 * entries in an untrusted workspace, so the eval worktree gets an explicit,
 * scoped list mirroring that file's pnpm/git entries instead.
 */
const ROOT_ALLOWED_TOOLS = [
  "Read",
  "Edit",
  "Write",
  "MultiEdit",
  "Glob",
  "Grep",
  "Bash(pnpm test:*)",
  "Bash(pnpm lint:*)",
  "Bash(pnpm typecheck:*)",
  "Bash(pnpm build:*)",
  "Bash(pnpm --dir *)",
  // A dep-bump task has to regenerate pnpm-lock.yaml; denied, the agent hand-edits it
  // instead and moves another package's resolved version with it (#11777).
  "Bash(pnpm install)",
  "Bash(pnpm install:*)",
  "Bash(pnpm view *)",
  "Bash(npm view *)",
  "Bash(git log *)",
  "Bash(git diff *)",
  "Bash(git status *)",
].join(",");

export class ClaudeCliAdapter extends CliAdapterBase {
  readonly name = "claude-cli";
  readonly cliBinary = "claude";
  protected override get displayName(): string {
    return "Claude";
  }

  protected override get authEnv(): EnvAllowlist {
    return CLAUDE_AUTH_ENV;
  }

  /**
   * Headless invocation: `-p <task> --output-format json`, plus
   * `--permission-mode bypassPermissions` so the CLI never blocks on an
   * interactive tool-permission prompt (the worktree is already the
   * isolation boundary, per ADR-005). As root the CLI refuses
   * `bypassPermissions`, so `acceptEdits` + `--allowedTools` is used (#11776). `--model`
   * and `--max-turns` are forwarded only when the caller sets them.
   */
  protected buildArgs(config: AdapterConfig): string[] {
    const args = ["-p", config.taskDescription, "--output-format", "json"];
    if (process.getuid?.() === 0) {
      args.push("--permission-mode", "acceptEdits", "--allowedTools", ROOT_ALLOWED_TOOLS);
    } else {
      args.push("--permission-mode", "bypassPermissions");
    }
    if (config.model) {
      args.push("--model", config.model);
    }
    if (config.maxTurns) {
      args.push("--max-turns", String(config.maxTurns));
    }
    return args;
  }

  /**
   * Parses real cost/tokenUsage/numTurns from the `--output-format json`
   * result object requested by buildArgs (#3585).
   */
  protected override parseUsage(stdout: string): CliUsage {
    return parseClaudeCliUsage(stdout);
  }

  /**
   * Recovers Claude CLI's `is_error`/`result`/`subtype` failure message from
   * the same JSON stdout blob, falling back to raw stderr in
   * CliAdapterBase.dispatch() when stdout isn't JSON (ADR-017 failure-PR-body
   * contract, mirrors opencode-adapter.ts).
   */
  protected override parseErrorFromStdout(stdout: string): string | undefined {
    return extractClaudeCliError(stdout);
  }

  /** The `result` field of a successful run: the agent's final summary (#10137). */
  protected override parseResultText(stdout: string): string | undefined {
    return extractClaudeCliResultText(stdout);
  }

  protected override parsePermissionDenials(stdout: string): readonly string[] {
    return extractClaudeCliDenials(stdout);
  }
}
