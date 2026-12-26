/** Modules served by `pwa/shipped-data.ts` from the shipped-features snapshot. */
declare module "virtual:shipped-summary" {
  import type { ShippedSummaryData } from "./data/shipped-features-model";

  const data: ShippedSummaryData;
  export default data;
}

declare module "virtual:shipped-story-loaders" {
  import type { ShippedFeature } from "./data/shipped-features-model";

  const loaders: Readonly<Record<string, () => Promise<{ readonly default: ShippedFeature }>>>;
  export default loaders;
}
