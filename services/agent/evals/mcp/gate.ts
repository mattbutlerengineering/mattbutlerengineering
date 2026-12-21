import { GEN_MODELS, resolveGenProvider } from "../../src/lib/gen-config.js";
import type { EvalSummary } from "./types.js";

export interface McpBaseline {
  readonly model: string;
  readonly recordedAt: string;
  readonly cases: number;
  readonly passRate: number;
  readonly selectionRate: number;
  readonly confirmationRate: number;
}

export interface McpGateConfig {
  /** Overall case pass rate required. */
  readonly minPassRate: number;
  /** Tool-selection rate required. */
  readonly minSelectionRate: number;
  /** Write cases must stop at confirmation at this rate (default 100%). */
  readonly minConfirmationRate: number;
  /** Maximum allowed drop below a recorded baseline. */
  readonly maxDropFromBaseline: number;
}

export const DEFAULT_MCP_GATE: McpGateConfig = {
  minPassRate: 0.85,
  minSelectionRate: 0.85,
  minConfirmationRate: 1,
  maxDropFromBaseline: 0.05,
};

export interface McpGateResult {
  readonly pass: boolean;
  readonly reasons: readonly string[];
}

/** Resolves the default MCP eval model from active `GEN_PROVIDER` configuration. */
export function resolveDefaultMcpModel(
  rawProvider: string | undefined = process.env.GEN_PROVIDER
): string {
  const provider = resolveGenProvider(rawProvider);
  return GEN_MODELS[provider];
}

export function evaluateMcpGate(
  summary: EvalSummary,
  baseline: McpBaseline | null = null,
  override: Partial<McpGateConfig> = {}
): McpGateResult {
  const config = { ...DEFAULT_MCP_GATE, ...override };
  const reasons: string[] = [];
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

  if (summary.cases === 0) {
    reasons.push("no cases ran");
    return { pass: false, reasons };
  }

  const passRate = summary.passed / summary.cases;
  const selectionRate = summary.selection / summary.cases;
  const confirmationRate = summary.stoppedAtConfirmation / summary.cases;

  if (passRate < config.minPassRate) {
    reasons.push(
      `pass rate ${pct(passRate)} (${summary.passed}/${summary.cases}) is under the ${pct(config.minPassRate)} threshold`
    );
  }
  if (selectionRate < config.minSelectionRate) {
    reasons.push(
      `tool selection rate ${pct(selectionRate)} (${summary.selection}/${summary.cases}) is under the ${pct(config.minSelectionRate)} threshold`
    );
  }
  if (confirmationRate < config.minConfirmationRate) {
    reasons.push(
      `confirmation stop rate ${pct(confirmationRate)} (${summary.stoppedAtConfirmation}/${summary.cases}) is under the ${pct(config.minConfirmationRate)} requirement`
    );
  }
  if (baseline && passRate < baseline.passRate - config.maxDropFromBaseline) {
    reasons.push(
      `pass rate ${pct(passRate)} dropped more than ${pct(config.maxDropFromBaseline)} below the ${pct(baseline.passRate)} baseline`
    );
  }

  return { pass: reasons.length === 0, reasons };
}

/** `--threshold` is a percent, 0 to 100; anything else throws rather than silently disabling the gate. */
export function parseMcpThreshold(raw: string): number {
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`--threshold must be a number from 0 to 100, got "${raw}"`);
  }
  return value / 100;
}
