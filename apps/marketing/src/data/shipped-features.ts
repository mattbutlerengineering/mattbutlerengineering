import data from "virtual:shipped-summary";
import type { ShippedSummary } from "./shipped-features-model.js";

/**
 * "Shipped by the factory" list data. `pwa/shipped-data.ts` derives it from the
 * committed snapshot at build time — never fetched at runtime. A story's full
 * detail is loaded separately (`shipped-story.ts`).
 */
export type { ShippedFeature, ShippedPr, ShippedSummary } from "./shipped-features-model.js";

/** Every shipped feature, newest first. */
export const SHIPPED_FEATURES: readonly ShippedSummary[] = data.features;

/** When the snapshot's newest story was generated. */
export const SHIPPED_GENERATED_AT: string = data.generatedAt;

export function findShippedSummary(slug: string): ShippedSummary | undefined {
  return SHIPPED_FEATURES.find((feature) => feature.slug === slug);
}
