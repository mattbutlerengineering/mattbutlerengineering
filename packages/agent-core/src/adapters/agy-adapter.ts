/**
 * AgyAdapter — spawns the Google Antigravity CLI (`agy`) in headless JSON mode
 * inside an isolated worktree, authenticating against the local Antigravity
 * account instead of `ANTHROPIC_API_KEY`.
 *
 * Explicitly selectable only (`--adapter agy`). Not part of the ADR-017 `auto`
 * failover cascade (claude → opencode), so enabling it never alters what `auto`
 * resolves to in environments that already work.
 */

import { CliAdapterBase } from "./cli-adapter-base.js";
import type { AdapterConfig } from "../cli-adapter.js";
import {
  parseAgyUsage,
  extractAgyError,
  extractAgyResultText,
  type CliUsage,
} from "./cli-usage-parser.js";
import type { EnvAllowlist } from "./cli-env.js";

const DEFAULT_AGY_STANDARD_MODEL = "gemini-4-neon-medium";
const DEFAULT_AGY_DEEP_MODEL = "gemini-4-neon-high";
const AGY_EXPLICIT_MODEL = /^(gemini-|claude-(opus|sonnet)-5-5-(low|medium|high)$)/;

/**
 * The session router and eval CLI default `model` to a Claude SDK identifier
 * (e.g. `claude-sonnet-4-6`). Preserve explicit `agy` model IDs verbatim and
 * map Claude tier names onto the default Antigravity Gemini models so `agy`
 * never rejects a Claude SDK model string.
 */
function agyModelToForward(model: string | undefined): string {
  if (model && AGY_EXPLICIT_MODEL.test(model)) {
    return model;
  }
  if (model && /opus/i.test(model)) {
    return process.env["ROUTINE_MODEL_AGY_DEEP"] ?? DEFAULT_AGY_DEEP_MODEL;
  }
  return process.env["ROUTINE_MODEL_AGY_STANDARD"] ?? DEFAULT_AGY_STANDARD_MODEL;
}

export class AgyAdapter extends CliAdapterBase {
  readonly name = "agy";
  readonly cliBinary = "agy";

  protected override get displayName(): string {
    return "Antigravity";
  }

  protected override get authEnv(): EnvAllowlist {
    return {
      names: ["ROUTINE_MODEL_AGY_STANDARD", "ROUTINE_MODEL_AGY_DEEP"],
      prefixes: ["ANTIGRAVITY_", "AGY_", "GEMINI_", "GOOGLE_"],
    };
  }

  /**
   * Headless invocation: `-p <task> --output-format json --dangerously-skip-permissions`.
   * The worktree is the isolation boundary (ADR-005). `--model` is always
   * resolved to an `agy`-valid model ID, and `--print-timeout` is forwarded
   * when the caller specifies `timeoutMs`.
   */
  protected buildArgs(config: AdapterConfig): string[] {
    const args = [
      "-p",
      config.taskDescription,
      "--output-format",
      "json",
      "--dangerously-skip-permissions",
      "--model",
      agyModelToForward(config.model),
    ];
    if (config.timeoutMs !== undefined && config.timeoutMs > 0) {
      const timeoutSeconds = Math.max(1, Math.ceil(config.timeoutMs / 1000));
      args.push("--print-timeout", `${timeoutSeconds}s`);
    }
    return args;
  }

  protected override parseUsage(stdout: string): CliUsage {
    return parseAgyUsage(stdout);
  }

  protected override parseErrorFromStdout(stdout: string): string | undefined {
    return extractAgyError(stdout);
  }

  protected override parseResultText(stdout: string): string | undefined {
    return extractAgyResultText(stdout);
  }
}
