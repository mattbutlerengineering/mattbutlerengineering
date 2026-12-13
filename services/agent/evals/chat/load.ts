import { readFile } from "node:fs/promises";
import { z } from "zod";
import { baselineSchema, caseSchema, type Baseline, type ChatEvalCase } from "./types.js";

/** Validates raw case JSON. A malformed case fails the load, naming it, rather than scoring as zero. */
export function parseCases(raw: unknown): readonly ChatEvalCase[] {
  if (!Array.isArray(raw)) throw new Error("chat eval cases must be a JSON array");
  const seen = new Set<string>();
  return raw.map((item: unknown, index) => {
    const label = (item as { id?: unknown } | null)?.id ?? `#${index}`;
    const parsed = caseSchema.safeParse(item);
    if (!parsed.success) {
      throw new Error(`chat eval case ${String(label)}: ${z.prettifyError(parsed.error)}`);
    }
    if (seen.has(parsed.data.id)) throw new Error(`duplicate chat eval case id ${parsed.data.id}`);
    seen.add(parsed.data.id);
    return parsed.data;
  });
}

export async function loadCases(file: URL | string): Promise<readonly ChatEvalCase[]> {
  return parseCases(JSON.parse(await readFile(file, "utf8")) as unknown);
}

/** `baseline.json` holds `{ "baseline": null }` until the Owner records a live run. */
export function parseBaseline(raw: unknown): Baseline | null {
  return z.object({ baseline: baselineSchema.nullable() }).parse(raw).baseline;
}

export async function loadBaseline(file: URL | string): Promise<Baseline | null> {
  return parseBaseline(JSON.parse(await readFile(file, "utf8")) as unknown);
}
