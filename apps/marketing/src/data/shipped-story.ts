import loaders from "virtual:shipped-story-loaders";
import type { ShippedFeature } from "./shipped-features-model.js";

/** One story in full, from its own chunk. Only the story page imports this. */
export async function loadShippedStory(slug: string): Promise<ShippedFeature> {
  const load = Object.hasOwn(loaders, slug) ? loaders[slug] : undefined;
  if (load === undefined) throw new Error(`no shipped story for ${slug}`);
  const story = await load();
  // A stale deploy resolves a dead chunk as undefined while the page reloads
  // (see utils/lazy-page.ts): never settle, so the loading status stays up.
  if (!story) return new Promise<never>(() => undefined);
  return story.default;
}
