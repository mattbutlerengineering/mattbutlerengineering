/**
 * Splits `src/data/shipped-features.json` at build time, so the chunk the list
 * views load carries one small summary per feature and each story's detail is
 * its own chunk, fetched when that story is opened.
 *
 * - `virtual:shipped-summary`: what the list views render
 * - `virtual:shipped-story-loaders`: slug to dynamic import
 * - `virtual:shipped-story/<slug>`: one feature in full
 */
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";
import {
  isShippedFeaturesSnapshot,
  selectShippedFeatures,
  summarizeFeature,
} from "../src/data/shipped-features-model.js";

const SUMMARY_ID = "virtual:shipped-summary";
const LOADERS_ID = "virtual:shipped-story-loaders";
const STORY_PREFIX = "virtual:shipped-story/";

/** Rollup's marker for an id no other plugin should try to read from disk. */
const RESOLVED = "\0";

export interface ShippedModules {
  readonly summary: string;
  readonly loaders: string;
  readonly stories: ReadonlyMap<string, string>;
}

/** JSON.stringify leaves these as-is, and they are unsafe in generated code. */
const toCodeString = (value: string): string =>
  JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
  );

const asModule = (value: unknown): string => `export default ${JSON.stringify(value)};`;

export function buildShippedModules(raw: unknown): ShippedModules {
  // Throw, rather than ship an empty list: every story would silently vanish.
  if (!isShippedFeaturesSnapshot(raw)) {
    throw new Error("shipped-features snapshot does not match its schema");
  }
  const features = selectShippedFeatures(raw);
  const loaders = features.map(
    ({ slug }) => `${toCodeString(slug)}: () => import(${toCodeString(STORY_PREFIX + slug)})`
  );
  return {
    summary: asModule({
      generatedAt: raw.generatedAt,
      features: features.map(summarizeFeature),
    }),
    loaders: `export default {\n${loaders.join(",\n")}\n};`,
    stories: new Map(features.map((feature) => [feature.slug, asModule(feature)])),
  };
}

/** True for the per-story chunks, which are neither precached nor budgeted. */
export function isShippedStoryModule(id: string | null | undefined): boolean {
  return id?.startsWith(RESOLVED + STORY_PREFIX) ?? false;
}

export function shippedDataPlugin(snapshotPath: string): Plugin {
  let modules: ShippedModules | undefined;
  const read = (): ShippedModules =>
    buildShippedModules(JSON.parse(readFileSync(snapshotPath, "utf8")));

  return {
    name: "shipped-data",
    buildStart() {
      modules = undefined;
    },
    resolveId(id) {
      const ours = id === SUMMARY_ID || id === LOADERS_ID || id.startsWith(STORY_PREFIX);
      return ours ? RESOLVED + id : null;
    },
    load(resolved) {
      if (!resolved.startsWith(`${RESOLVED}virtual:shipped-`)) return null;
      this.addWatchFile(snapshotPath);
      modules ??= read();
      const id = resolved.slice(RESOLVED.length);
      if (id === SUMMARY_ID) return modules.summary;
      if (id === LOADERS_ID) return modules.loaders;
      const story = modules.stories.get(id.slice(STORY_PREFIX.length));
      if (story === undefined) throw new Error(`no shipped story for ${id}`);
      return story;
    },
  };
}
