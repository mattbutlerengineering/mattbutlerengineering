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
  type CliUsage,
} from "./cli-usage-parser.js";
import type { EnvAllowlist } from "./cli-env.js";

export class ClaudeCliAdapter extends CliAdapterBase {
  readonly name = "claude-cli";
  readonly cliBinary = "claude";
  protected override get displayName(): string {
    return "Claude";
  }

  /** Subscription login lives under HOME/Keychain; these cover the env-based forms. */
  protected override get authEnv(): EnvAllowlist {
    return {
      names: [
        ...["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY"],
        ...["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS"],
      ],
      prefixes: [],
    };
  }

  /**
   * Headless invocation: `-p <task> --output-format json`, plus
   * `--permission-mode bypassPermissions` so the CLI never blocks on an
   * interactive tool-permission prompt (the worktree is already the
   * isolation boundary, per ADR-005). `--model`
   * and `--max-turns` are forwarded only when the caller sets them.
   */
  protected buildArgs(config: AdapterConfig): string[] {
    const args = [
      "-p",
      config.taskDescription,
      "--output-format",
      "json",
      "--permission-mode",
      "bypassPermissions",
    ];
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
}
