import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REFERENCE_DOC = resolve(__dirname, "../docs/reference.md");
const BACKLOG_DOC = resolve(__dirname, "../docs/IMPROVEMENT-BACKLOG.md");

/** Capability phrase of each checked-off backlog line, e.g. "Guest edit flow". */
function completedCapabilities(markdown: string): string[] {
  const section = markdown.slice(markdown.indexOf("## Completed Items"));
  const lines = section.split("\n").slice(1);
  const end = lines.findIndex((line) => /^#{1,6}\s/.test(line));
  const rows = end === -1 ? lines : lines.slice(0, end);
  return rows.flatMap((row) => {
    const match = /^- \[x\] \*\*[^*]+\*\*\s+([^—]+?)\s+—/.exec(row);
    return match?.[1] ? [match[1]] : [];
  });
}

/** The "Known Gaps" bullet list in reference.md. */
function knownGapsSection(markdown: string): string {
  const start = markdown.indexOf("### Known Gaps");
  const rest = markdown.slice(start);
  const lines = rest.split("\n").slice(1);
  const end = lines.findIndex((line) => /^#{1,6}\s/.test(line));
  return (end === -1 ? lines : lines.slice(0, end)).join("\n");
}

describe("hospitality backlog docs", () => {
  it("reference.md Known Gaps names nothing IMPROVEMENT-BACKLOG.md already marks done", () => {
    const backlog = readFileSync(BACKLOG_DOC, "utf8");
    const reference = readFileSync(REFERENCE_DOC, "utf8");
    const gaps = knownGapsSection(reference);
    const shipped = completedCapabilities(backlog);

    const stillClaimedAsGaps = shipped.filter((capability) => gaps.includes(capability));

    expect(stillClaimedAsGaps).toEqual([]);
  });
});
