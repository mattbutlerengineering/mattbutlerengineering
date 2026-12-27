/**
 * CliAdapterBase — shared lifecycle and utility methods for CLI-based agent adapters.
 *
 * Concrete subclasses must provide:
 *   - `name`        — unique adapter identifier
 *   - `cliBinary`   — the CLI binary name used with `which` and `execFile`
 *   - `buildArgs`   — construct the CLI argument list for a given config
 *
 * The base class owns: isAvailable, dispatch (full lifecycle), runSession, truncateTask,
 * detectRateLimiting, checkForChanges, spawnCli.
 */

import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";
import type { AgentAdapter, AdapterConfig, AdapterResult } from "../cli-adapter.js";
import { scanForRateLimitPatterns } from "../rate-limit-detector.js";
import { createDefaultPhaseDeps } from "../phases/default-deps.js";
import type { PhaseDeps } from "../phases/index.js";
import type { SessionConfig, SessionEventCallback, SessionResult } from "../types.js";
import { runCliAdapterSession } from "./run-cli-adapter-session.js";
import type { CliAdapterContract } from "./cli-adapter-contract.js";
import type { CliUsage } from "./cli-usage-parser.js";
import { buildCliEnv, type EnvAllowlist } from "./cli-env.js";
import { assertWorktreeUntouched, buildGitEnv } from "../worktree-guard.js";

const execFileAsync = promisify(execFileCb);

/** Default subprocess timeout: 10 minutes */
const DEFAULT_TIMEOUT_MS = 600_000;

/** Bound every `git` subprocess call so a hang fails fast. */
const GIT_TIMEOUT_MS = 60_000;

/** Maximum task description length passed to CLI (prevent arg overflow) */
const MAX_TASK_LENGTH = 8_000;

export abstract class CliAdapterBase implements AgentAdapter, CliAdapterContract {
  /** Unique adapter name matching AgentAdapter.name. */
  abstract readonly name: string;

  /** CLI binary to invoke and to check availability with `which`. */
  abstract readonly cliBinary: string;

  /**
   * Human-readable display name used in error messages (e.g. "Gemini", "OpenCode").
   * Defaults to `name` — override in subclasses if display casing differs.
   */
  protected get displayName(): string {
    return this.name;
  }

  /**
   * Build the argument list for the CLI subprocess.
   * The task description passed here is already truncated.
   */
  protected abstract buildArgs(config: AdapterConfig): string[];

  /**
   * Variables the CLI needs beyond the shared toolchain set: its own auth and
   * configuration. Everything else in the parent env is withheld (cli-env.ts).
   */
  protected get authEnv(): EnvAllowlist {
    return { names: [], prefixes: [] };
  }

  /**
   * Parse cost/token usage from the CLI's stdout, when the CLI backend
   * exposes machine-readable usage data. Base implementation reports none;
   * concrete adapters override this once they know their CLI's usage format
   * (see cli-usage-parser.ts).
   */
  protected parseUsage(_stdout: string): CliUsage {
    return {};
  }

  /**
   * Recover a human-readable error message from the CLI's stdout when the
   * run failed, for backends that emit structured JSON there instead of (or
   * in addition to) stderr. Base implementation reports none — `dispatch()`
   * falls through to the raw stderr text (see ADR-017 failure-PR-body
   * contract, #3019).
   */
  protected parseErrorFromStdout(_stdout: string): string | undefined {
    return undefined;
  }

  /**
   * Recover the agent's final summary from the CLI's stdout, for backends that
   * emit one in machine-readable form. Base implementation reports none.
   */
  protected parseResultText(_stdout: string): string | undefined {
    return undefined;
  }

  /** Tool calls the CLI reports it denied. Base implementation reports none. */
  protected parsePermissionDenials(_stdout: string): readonly string[] {
    return [];
  }

  // ── Public AgentAdapter implementation ──────────────────────────

  /**
   * Check whether the CLI binary is available on PATH.
   */
  async isAvailable(): Promise<boolean> {
    try {
      await execFileAsync("which", [this.cliBinary]);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Execute the shared CLI adapter lifecycle WITHOUT committing:
   *   1. Truncate task description
   *   2. Spawn the CLI subprocess via buildArgs
   *   3. Detect rate limiting in combined output
   *   4. Check for git changes
   *   5. Return normalized AdapterResult
   * The Phase pipeline (`run-cli-adapter-session.ts`) calls this and leaves the
   * commit to `VerificationPhase`, mirroring how Claude's QueryPhase never
   * commits either (#3234).
   */
  async dispatch(config: AdapterConfig): Promise<AdapterResult> {
    const startTime = Date.now();
    const timeout = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const truncatedConfig = {
      ...config,
      taskDescription: this.truncateTask(config.taskDescription),
    };
    const args = this.buildArgs(truncatedConfig);

    const { stdout, stderr, exitedSuccessfully } = await this.spawnCli(
      args,
      config.worktreePath,
      timeout
    );

    const combinedOutput = `${stdout}\n${stderr}`;
    const rateLimited = this.detectRateLimiting(combinedOutput);
    const hasChanges = await this.checkForChanges(config.worktreePath);
    const durationMs = Date.now() - startTime;
    const usage = this.parseUsage(stdout);
    const resultText = this.parseResultText(stdout);
    const permissionDenials = this.parsePermissionDenials(stdout);

    return {
      success: exitedSuccessfully,
      hasChanges,
      durationMs,
      rateLimited,
      ...usage,
      ...(resultText ? { resultText } : {}),
      ...(permissionDenials.length > 0 ? { permissionDenials } : {}),
      ...(exitedSuccessfully
        ? {}
        : {
            error:
              this.parseErrorFromStdout(stdout) ??
              (stderr || `${this.displayName} CLI exited with non-zero status`),
          }),
    };
  }

  /**
   * Run a full agent session (worktree → CLI dispatch → gates → publish)
   * through the shared `runCliAdapterSession()` pipeline — the seam
   * `runAgentSession()` calls for the CLI backends,
   * mirroring `ClaudeAdapter.runSession()` (#2973).
   */
  async runSession(
    config: SessionConfig,
    onEvent?: SessionEventCallback,
    deps: PhaseDeps = createDefaultPhaseDeps(),
    signal?: AbortSignal
  ): Promise<SessionResult> {
    return runCliAdapterSession(this, config, onEvent, deps, signal);
  }

  // ── Protected shared utilities ───────────────────────────────────

  /**
   * Truncate a task description to a safe length for CLI arguments.
   */
  protected truncateTask(task: string, maxLength: number = MAX_TASK_LENGTH): string {
    if (task.length <= maxLength) return task;
    return task.slice(0, maxLength - 3) + "...";
  }

  /**
   * Scan combined CLI output for rate-limit indicators.
   * Delegates to the shared scanForRateLimitPatterns utility in rate-limit-detector.ts.
   */
  protected detectRateLimiting(output: string): boolean {
    return scanForRateLimitPatterns(output);
  }

  // ── Private helpers ──────────────────────────────────────────────

  /**
   * Spawn the CLI binary and capture stdout/stderr.
   * Returns a structured result regardless of exit code.
   */
  private async spawnCli(
    args: readonly string[],
    cwd: string,
    timeout: number
  ): Promise<{ stdout: string; stderr: string; exitedSuccessfully: boolean }> {
    try {
      const pending = execFileAsync(this.cliBinary, [...args], {
        cwd,
        env: buildCliEnv(process.env, this.authEnv),
        timeout,
        maxBuffer: 10 * 1024 * 1024, // 10 MB
      });
      // Close stdin so `claude -p` does not stall 3s waiting for piped input (#11776).
      pending.child?.stdin?.end();
      const result = await pending;
      return { stdout: result.stdout, stderr: result.stderr, exitedSuccessfully: true };
    } catch (err: unknown) {
      const execError = err as { stdout?: string; stderr?: string };
      return {
        stdout: execError.stdout ?? "",
        stderr: execError.stderr ?? "",
        exitedSuccessfully: false,
      };
    }
  }

  /**
   * Check if the worktree has uncommitted changes via `git status --porcelain`.
   */
  private async checkForChanges(worktreePath: string): Promise<boolean> {
    await assertWorktreeUntouched(worktreePath);
    try {
      const { stdout } = await execFileAsync("git", ["-C", worktreePath, "status", "--porcelain"], {
        env: buildGitEnv(),
        timeout: GIT_TIMEOUT_MS,
      });
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  }
}
