import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { selectShippedFeatures } from "../src/data/shipped-features-model.js";
import { buildShippedModules, shippedDataPlugin } from "./shipped-data.js";

const SNAPSHOT_PATH = resolve(import.meta.dirname, "../src/data/shipped-features.json");
const committed: unknown = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"));

const moduleValue = (source: string | undefined): unknown => {
  if (source === undefined) throw new Error("module missing");
  return JSON.parse(source.replace(/^export default /, "").replace(/;$/, ""));
};

describe("buildShippedModules", () => {
  const modules = buildShippedModules(committed);
  const features = selectShippedFeatures(committed);

  it("keeps every feature, in order, with only the fields list views render", () => {
    const summary = moduleValue(modules.summary) as { features: Array<Record<string, unknown>> };
    expect(summary.features.map((f) => f.slug)).toEqual(features.map((f) => f.slug));
    for (const feature of summary.features) {
      expect(Object.keys(feature).sort()).toEqual([
        "childCount",
        "lastMergedAt",
        "live",
        "prCount",
        "slug",
        "title",
        "wallClockHours",
      ]);
    }
  });

  it("holds each feature's full detail in its own module", () => {
    expect([...modules.stories.keys()]).toEqual(features.map((f) => f.slug));
    for (const feature of features) {
      expect(moduleValue(modules.stories.get(feature.slug))).toEqual(feature);
    }
  });

  it("maps every slug to a dynamic import of its own module", () => {
    for (const feature of features) {
      expect(modules.loaders).toContain(
        `${JSON.stringify(feature.slug)}: () => import(${JSON.stringify(
          `virtual:shipped-story/${feature.slug}`
        )})`
      );
    }
  });

  it("escapes markup and line separators in the generated code", () => {
    const snapshot = committed as { features: Array<Record<string, unknown>> };
    const hostile = { ...snapshot.features[0], slug: "</script>\u2028" };

    const { loaders } = buildShippedModules({ ...snapshot, features: [hostile] });

    expect(loaders).not.toContain("</script>");
    expect(loaders).not.toContain("\u2028");
  });

  it("fails the build on a malformed snapshot instead of dropping every story", () => {
    expect(() => buildShippedModules({ features: "nope" })).toThrow(/shipped-features/);
  });
});

describe("shippedDataPlugin", () => {
  const plugin = shippedDataPlugin(SNAPSHOT_PATH);
  const resolveId = plugin.resolveId as (id: string) => string | null;
  const load = plugin.load as (this: unknown, id: string) => string | null;
  const context = { addWatchFile: () => undefined };

  it("serves the virtual modules and ignores every other id", () => {
    const id = resolveId("virtual:shipped-summary");
    expect(load.call(context, id ?? "")).toBe(buildShippedModules(committed).summary);
    expect(resolveId("react")).toBeNull();
    expect(load.call(context, "/src/main.tsx")).toBeNull();
  });

  it("refuses an unknown story slug", () => {
    const id = resolveId("virtual:shipped-story/no-such-story") ?? "";
    expect(() => load.call(context, id)).toThrow(/no-such-story/);
  });
});
