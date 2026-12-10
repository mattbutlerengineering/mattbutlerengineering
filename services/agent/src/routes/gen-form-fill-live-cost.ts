/**
 * Cost report for the live form-fill run (#11723, part of #10754 and #10775). Pure: it collects the
 * `gen-form-fill cost log` lines the route writes, prices them and prints cost per turn and cost per
 * filled form. A turn with no cost line is missing, never zero.
 */

export const FORM_FILL_COST_LABEL = "gen-form-fill cost log";

export interface CostLogLine {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheCreationInputTokens: number;
}

/** USD per million tokens, the shape of `genPricingFor`. */
export interface TokenRates {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export interface FormFillTurnCost {
  /** Null when the turn wrote no cost line. */
  readonly costMicroUsd: number | null;
  /** The turn produced the expected patch. */
  readonly filled: boolean;
}

export interface FormFillFormCost {
  readonly form: string;
  readonly turns: readonly FormFillTurnCost[];
}

function parseCostLine(raw: string): CostLogLine | null {
  let parsed: ({ msg?: unknown } & Partial<CostLogLine>) | null;
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return null; // not a JSON log line
  }
  if (parsed?.msg !== FORM_FILL_COST_LABEL) return null;
  return {
    inputTokens: parsed.inputTokens ?? 0,
    outputTokens: parsed.outputTokens ?? 0,
    cacheReadInputTokens: parsed.cacheReadInputTokens ?? 0,
    cacheCreationInputTokens: parsed.cacheCreationInputTokens ?? 0,
  };
}

/**
 * A pino destination that keeps only the form-fill cost lines. `drain()` returns the lines written
 * since the last call, so the harness calls it once per turn.
 */
export function createCostLogSink(): {
  stream: { write: (chunk: string) => void };
  drain: () => CostLogLine[];
} {
  let pending = "";
  let lines: CostLogLine[] = [];
  return {
    stream: {
      write(chunk: string) {
        pending += chunk;
        const parts = pending.split("\n");
        pending = parts.pop() ?? "";
        for (const part of parts) {
          if (part.trim() === "") continue;
          const line = parseCostLine(part);
          if (line) lines.push(line);
        }
      },
    },
    drain() {
      const out = lines;
      lines = [];
      return out;
    },
  };
}

/** Same arithmetic as `genCostMicroUsd`: input includes cached tokens. */
export function turnCostMicroUsd(line: CostLogLine, rates: TokenRates): number {
  const fresh = Math.max(
    0,
    line.inputTokens - line.cacheReadInputTokens - line.cacheCreationInputTokens
  );
  const usd =
    (fresh * rates.input +
      line.cacheReadInputTokens * rates.cacheRead +
      line.cacheCreationInputTokens * rates.cacheWrite +
      line.outputTokens * rates.output) /
    1_000_000;
  return Math.round(usd * 1_000_000);
}

const usd = (micro: number): string => `$${(micro / 1_000_000).toFixed(6)}`;

export function formatFormFillCosts(forms: readonly FormFillFormCost[]): string {
  return forms
    .map(({ form, turns }) => {
      const costed = turns.filter((t) => t.costMicroUsd !== null);
      const missing = turns.length - costed.length;
      if (costed.length === 0) return `${form}: cost missing (${missing} turn(s) had no cost line)`;
      const total = costed.reduce((sum, t) => sum + (t.costMicroUsd ?? 0), 0);
      const filled = costed.filter((t) => t.filled).length;
      const partial = missing > 0 ? ` (${costed.length} of ${turns.length} turns)` : "";
      const perForm = filled > 0 ? `${usd(total / filled)} per filled form` : "no filled form";
      const gap = missing > 0 ? `, ${missing} turn(s) missing a cost line` : "";
      return `${form}: ${usd(total / costed.length)} per turn${partial}, ${perForm}${gap}`;
    })
    .join("\n");
}
