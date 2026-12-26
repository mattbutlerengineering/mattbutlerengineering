/** Modules served by `pwa/shipped-data.ts` from the shipped-features snapshot. */
declare module "virtual:shipped-summary" {
  import type { ShippedSummaryData } from "./data/shipped-features-model";

  const data: ShippedSummaryData;
  export default data;
}

declare module "virtual:shipped-story-loaders" {
  import type { ShippedFeature } from "./data/shipped-features-model";

  type StoryModule = { readonly default: ShippedFeature };
  /** Resolves undefined when vite:preloadError was handled (utils/preload-reload.ts). */
  const loaders: Readonly<Record<string, () => Promise<StoryModule | undefined>>>;
  export default loaders;
}
