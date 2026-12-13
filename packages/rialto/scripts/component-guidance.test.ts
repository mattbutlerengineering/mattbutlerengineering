import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const guidanceDir = join(root, "docs", "components");
const baselinePath = join(guidanceDir, "guidance-baseline.json");

/** Sections every component guidance page must have, in this order. See components/TEMPLATE.md. */
const REQUIRED_SECTIONS = [
  "When to use",
  "Content",
  "States",
  "Accessibility",
  "Consistency",
  "Do and don't",
  "Gaps",
];

const NOT_COMPONENT_PAGES = new Set(["index.md", "TEMPLATE.md"]);

/** A component is a folder in src/components with a `<Name>.tsx` (so not `_ambient`). */
const components = readdirSync(join(root, "src", "components"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((name) => existsSync(join(root, "src", "components", name, `${name}.tsx`)))
  .sort();

const pages = readdirSync(guidanceDir)
  .filter((file) => file.endsWith(".md") && !NOT_COMPONENT_PAGES.has(file))
  .map((file) => file.replace(/\.md$/, ""))
  .sort();

const baseline: string[] = (JSON.parse(readFileSync(baselinePath, "utf8")) as { missing: string[] })
  .missing;

function headings(markdown: string): string[] {
  return [...markdown.matchAll(/^## (.+)$/gm)].map((match) => match[1] ?? "");
}

describe("component guidance", () => {
  it("has a page for every component, except those in the baseline", () => {
    const missing = components.filter((name) => !pages.includes(name) && !baseline.includes(name));
    expect(
      missing,
      `Add docs/components/<Name>.md (copy TEMPLATE.md) for: ${missing.join(", ")}`
    ).toEqual([]);
  });

  it("only lists components in the baseline that still lack a page (the ratchet shrinks)", () => {
    const stale = baseline.filter((name) => pages.includes(name));
    expect(stale, `Delete from guidance-baseline.json: ${stale.join(", ")}`).toEqual([]);
  });

  it("only lists real components in the baseline", () => {
    expect(baseline.filter((name) => !components.includes(name))).toEqual([]);
  });

  it("keeps the baseline sorted and free of duplicates", () => {
    expect(baseline).toEqual([...new Set(baseline)].sort());
  });

  it("has no page for a component that does not exist", () => {
    expect(pages.filter((name) => !components.includes(name))).toEqual([]);
  });

  it("starts with the first slice of guidance written", () => {
    expect(pages.length).toBeGreaterThanOrEqual(15);
  });

  it.each(pages)("%s page has the template sections in order", (name) => {
    const markdown = readFileSync(join(guidanceDir, `${name}.md`), "utf8");
    expect(markdown.startsWith(`# ${name}\n`)).toBe(true);
    expect(headings(markdown)).toEqual(REQUIRED_SECTIONS);
  });

  it.each(pages)("%s page has a Do and don't table and a Gaps list or 'None found'", (name) => {
    const markdown = readFileSync(join(guidanceDir, `${name}.md`), "utf8");
    expect(markdown).toMatch(/\| Do\s+\| Don't\s+\|/);
    const gaps = markdown.split("## Gaps")[1] ?? "";
    expect(gaps.trim().length).toBeGreaterThan(0);
  });

  it("lists every written page in the index", () => {
    const index = readFileSync(join(guidanceDir, "index.md"), "utf8");
    expect(pages.filter((name) => !index.includes(`(${name}.md)`))).toEqual([]);
  });
});
