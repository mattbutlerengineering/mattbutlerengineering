import { execFileSync } from "node:child_process";

/** Signature-compatible with execFileSync for injection in tests. */
export type ExecRunner = (
  cmd: string,
  args: string[],
  opts: { encoding: "utf-8"; timeout: number; maxBuffer: number }
) => string;

export interface ExecRunnerOptions {
  /** Injected runner — defaults to node's execFileSync. */
  runner?: ExecRunner;
  /** Timeout in milliseconds. Defaults to 15 000. */
  timeoutMs?: number;
}

/**
 * execFileSync defaults to a 1 MB stdout cap, so a large `gh` response (the
 * 1,400-comment heartbeat issue) died with ENOBUFS and failed
 * routine-liveness (#11107).
 */
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;

/**
 * Creates a gh exec wrapper with centralized timeout and error handling.
 * Returns the trimmed stdout string on success; throws on failure.
 */
export function createExecRunner(opts: ExecRunnerOptions = {}) {
  const runner = opts.runner ?? (execFileSync as ExecRunner);
  const timeout = opts.timeoutMs ?? 15_000;

  return function run(cmd: string, args: string[]): string {
    return (
      runner(cmd, args, { encoding: "utf-8", timeout, maxBuffer: MAX_BUFFER_BYTES }) as string
    ).trim();
  };
}
