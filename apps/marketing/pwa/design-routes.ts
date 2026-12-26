import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { designHead, parseDesignDoc } from "../src/data/design-doc.js";
import type { RouteMeta } from "../src/utils/route-meta-data.js";

/** One prerendered route per published design, so routeHtmlPlugin writes its head. */
export function readDesignRoutes(dir: string): readonly RouteMeta[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md") && name !== "README.md")
    .sort()
    .map((name) => {
      const slug = name.slice(0, -".md".length);
      const design = parseDesignDoc(slug, readFileSync(join(dir, name), "utf8"));
      return { pattern: `/designs/${slug}`, ...designHead(design) };
    });
}
