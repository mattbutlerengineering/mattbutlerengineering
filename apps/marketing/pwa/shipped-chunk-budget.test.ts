/**
 * The `shipped-features-*.js` lazy chunk carries only what the list views render:
 * one summary per feature, derived at build time by `shipped-data.ts`. Each
 * story's detail is its own chunk. While the chunk held the whole snapshot it
 * outgrew its budget every few days (#12605, #14053).
 *
 * `size:check` can only see the chunk after a full install-and-build chain. The
 * summaries' compressed size does not need a bundler, so this makes the same call
 * in the fast `Test` leg, with the budget read from `package.json`.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { describe, expect, it } from "vitest";
import { selectShippedFeatures, summarizeFeature } from "../src/data/shipped-features-model.js";

const APP = resolve(import.meta.dirname, "..");
const BUDGET_ENTRY = "Shipped Features (lazy chunk)";

/** What one feature may add to the list chunk. Story detail would be ~550 B. */
const MAX_BYTES_PER_FEATURE = 100;

interface SizeLimitEntry {
  readonly name: string;
  readonly path: string;
  readonly limit: string;
}

const readJson = (file: string): unknown => JSON.parse(readFileSync(resolve(APP, file), "utf8"));

function budgetEntry(): SizeLimitEntry {
  const pkg = readJson("package.json") as { "size-limit": SizeLimitEntry[] };
  const entry = pkg["size-limit"].find((e) => e.name === BUDGET_ENTRY);
  if (entry === undefined) throw new Error(`no size-limit entry named "${BUDGET_ENTRY}"`);
  return entry;
}

/** Parses "30 kB" into bytes, decimal as size-limit reads it. */
function budgetToBytes(limit: string): number {
  const match = /^([\d.]+) kB$/.exec(limit);
  if (!match) throw new Error(`unparseable size-limit budget: ${limit}`);
  return Number(match[1]) * 1000;
}

const features = selectShippedFeatures(readJson("src/data/shipped-features.json"));
const compressed = brotliCompressSync(Buffer.from(JSON.stringify(features.map(summarizeFeature))), {
  params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
}).length;

describe("shipped-features list chunk stays inside its budget", () => {
  it("is budgeted under the chunk's built name", () => {
    expect(budgetEntry().path).toBe("dist/assets/shipped-features-*.js");
  });

  it("grows by a summary, not a story, with each shipped feature", () => {
    expect(compressed / features.length).toBeLessThan(MAX_BYTES_PER_FEATURE);
  });

  it("keeps the committed snapshot's summaries at or under that budget", () => {
    expect(
      compressed,
      `shipped feature summaries compress to ${compressed} B, over the "${BUDGET_ENTRY}" ` +
        "budget in apps/marketing/package.json; size:check will fail on this too"
    ).toBeLessThanOrEqual(budgetToBytes(budgetEntry().limit));
  });
});
