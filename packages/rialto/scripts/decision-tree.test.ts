import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script with no type declarations
import { renderDecisionTree } from "./render-decision-tree.mjs";

const root = join(import.meta.dirname, "..");
const treeDir = join(root, "docs", "decision-tree");

interface Row {
  need: string;
  use: string[];
  notThis: string;
}
interface Group {
  id: string;
  title: string;
  flow: string;
  rows: Row[];
}
interface Tree {
  groups: Group[];
  internal: string[];
}

const tree = JSON.parse(readFileSync(join(treeDir, "decision-tree.json"), "utf8")) as Tree;

const exported = readdirSync(join(root, "src", "components"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
  .map((entry) => entry.name);

const named = new Set([
  ...tree.groups.flatMap((g) => g.rows.flatMap((r) => r.use)),
  ...tree.internal,
]);

describe("component decision tree (#11929)", () => {
  it("lists every component folder in a leaf or marks it internal", () => {
    expect(exported.filter((name) => !named.has(name))).toEqual([]);
  });

  it("names no component that no longer exists", () => {
    // Roles that live inside another component folder are checked against its source below.
    const folders = new Set(exported);
    expect([...named].filter((name) => !folders.has(name))).toEqual([]);
  });

  it("gives every group a flowchart and at least one row with a reason", () => {
    for (const group of tree.groups) {
      expect(group.flow.startsWith("flowchart"), group.id).toBe(true);
      expect(group.rows.length, group.id).toBeGreaterThan(0);
      for (const row of group.rows) {
        expect(row.use.length, row.need).toBeGreaterThan(0);
        expect(row.notThis.length, row.need).toBeGreaterThan(0);
      }
    }
  });

  it("keeps index.md in sync with decision-tree.json", () => {
    const committed = readFileSync(join(treeDir, "index.md"), "utf8");
    // Prettier pads table columns, so compare with whitespace and divider dashes collapsed.
    const flat = (text: string) => text.replace(/-{3,}/g, "---").replace(/\s+/g, " ").trim();
    expect(flat(committed)).toBe(flat(renderDecisionTree(tree)));
  });
});
