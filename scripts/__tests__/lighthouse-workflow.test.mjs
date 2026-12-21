import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/lighthouse.yml"), "utf8");
const ROUTE_HEAD_DATA = readFileSync(
  resolve(ROOT, "apps/rialto-web/src/data/route-head-data.ts"),
  "utf8"
);

describe("lighthouse.yml visual-test noindex exclusion (#12671)", () => {
  it("strips every rialto-web NOINDEX_PATHS fixture from the staged lh-dist tree before Run Lighthouse", () => {
    const match = ROUTE_HEAD_DATA.match(/NOINDEX_PATHS[^=]*=\s*new Set\(\[([^\]]+)\]\)/);
    expect(match, "NOINDEX_PATHS declaration in route-head-data.ts").not.toBeNull();

    const noindexPaths = [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(noindexPaths.length).toBeGreaterThan(0);

    const stageIdx = WORKFLOW.indexOf("name: Stage dist under app base path");
    const runIdx = WORKFLOW.indexOf("name: Run Lighthouse");
    expect(stageIdx).toBeGreaterThan(-1);
    expect(runIdx).toBeGreaterThan(stageIdx);

    const stageStep = WORKFLOW.slice(stageIdx, runIdx);
    for (const routePath of noindexPaths) {
      const stagedHtml = `lh-dist/rialto/${routePath.replace(/^\//, "")}.html`;
      expect(stageStep, `staged exclusion for ${routePath}`).toContain(stagedHtml);
    }

    // Must never delete from apps/rialto-web/dist itself — visual tests still serve those routes.
    expect(stageStep).not.toMatch(/rm\s+.*apps\//);
  });
});
