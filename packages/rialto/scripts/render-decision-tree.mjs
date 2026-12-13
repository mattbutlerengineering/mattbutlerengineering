// Renders docs/decision-tree/decision-tree.json to docs/decision-tree/index.md (#11929).
// `node scripts/render-decision-tree.mjs` writes the file; scripts/decision-tree.test.ts
// fails when the committed markdown differs from this output.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "..", "docs", "decision-tree");

function link(name) {
  // Per-component guidance pages (#11925) do not exist yet; name the component until they do.
  return `\`${name}\``;
}

function renderGroup(group) {
  const rows = group.rows
    .map((row) => `| ${row.need} | ${row.use.map(link).join(", ")} | ${row.notThis} |`)
    .join("\n");
  return [
    `## ${group.title}`,
    "",
    "```mermaid",
    group.flow,
    "```",
    "",
    "| I need to... | Use | Not this, because... |",
    "| --- | --- | --- |",
    rows,
    "",
  ].join("\n");
}

export function renderDecisionTree(tree) {
  return [
    "# Component decision tree",
    "",
    "<!-- Generated from decision-tree.json by scripts/render-decision-tree.mjs. Edit the JSON, then run the script. -->",
    "",
    "Start from the job, not the component name. Each group has a flowchart and a lookup table. The machine-readable source is [decision-tree.json](./decision-tree.json); agents read that file.",
    "",
    "Related: [patterns](../patterns/index.md) (how components combine), [content design](../content/index.md) (the words), and the older [master decision tree](../quick-reference/master-decision-tree.md) (form-level detail). How loading, success and failure show is decided in [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md).",
    "",
    "Groups: " +
      tree.groups
        .map(
          (g) =>
            `[${g.title}](#${g.title
              .toLowerCase()
              .replace(/[^a-z0-9 ]/g, "")
              .replace(/ /g, "-")})`
        )
        .join(", ") +
      ".",
    "",
    ...tree.groups.map(renderGroup),
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tree = JSON.parse(readFileSync(join(dir, "decision-tree.json"), "utf8"));
  writeFileSync(join(dir, "index.md"), renderDecisionTree(tree) + "\n");
}
