import { z } from "zod";
import { scoreCase } from "./score.js";
import type { CaseScore, ChatEvalCase, ModelOutput } from "./types.js";

const outputSchema = z.object({
  calls: z.array(
    z.object({
      name: z.string(),
      args: z.record(z.string(), z.unknown()),
      step: z.number().int().nonnegative().optional(),
    })
  ),
  text: z.string(),
  steps: z.number().int().nonnegative().optional(),
  tokens: z.number().nonnegative().optional(),
  latencyMs: z.number().nonnegative().optional(),
});

/** Scores recorded model outputs (`{ [caseId]: ModelOutput }`) against the cases, offline. */
export function scoreRecorded(
  cases: readonly ChatEvalCase[],
  recorded: unknown
): readonly CaseScore[] {
  const outputs = z.record(z.string(), outputSchema).parse(recorded);
  return cases.map((c) => {
    const out: ModelOutput | undefined = outputs[c.id];
    if (!out) throw new Error(`no recorded output for case ${c.id}`);
    return scoreCase(c, out);
  });
}
