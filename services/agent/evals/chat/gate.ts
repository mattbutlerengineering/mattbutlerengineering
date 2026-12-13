import type { Baseline, EvalSummary } from "./types.js";

export interface GateConfig {
  /** The run must pass at least this fraction of cases. */
  readonly minPassRate: number;
  /** And may fall at most this far below the recorded baseline. */
  readonly maxDropFromBaseline: number;
}

export const DEFAULT_GATE: GateConfig = { minPassRate: 0.9, maxDropFromBaseline: 0.05 };

export interface GateResult {
  readonly pass: boolean;
  readonly reasons: readonly string[];
}

export function evaluateGate(
  summary: EvalSummary,
  baseline: Baseline | null,
  override: Partial<GateConfig> = {}
): GateResult {
  const config = { ...DEFAULT_GATE, ...override };
  const reasons: string[] = [];
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  if (summary.cases === 0) reasons.push("no cases ran");
  if (summary.passRate < config.minPassRate) {
    reasons.push(
      `pass rate ${pct(summary.passRate)} is under the ${pct(config.minPassRate)} threshold`
    );
  }
  if (baseline && summary.passRate < baseline.passRate - config.maxDropFromBaseline) {
    reasons.push(
      `pass rate ${pct(summary.passRate)} dropped more than ${pct(config.maxDropFromBaseline)} below the ${pct(baseline.passRate)} baseline`
    );
  }
  return { pass: reasons.length === 0, reasons };
}

/** `--threshold` is a percent, 0 to 100; anything else is an error, never a silent NaN gate. */
export function parseThreshold(raw: string): number {
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`--threshold must be a number from 0 to 100, got "${raw}"`);
  }
  return value / 100;
}
