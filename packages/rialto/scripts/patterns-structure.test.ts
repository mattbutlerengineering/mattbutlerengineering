import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const repo = join(root, "..", "..");
const patternsDir = join(root, "docs", "patterns");

/** Sections every pattern page must have, in this order. See patterns/TEMPLATE.md. */
const REQUIRED_SECTIONS = [
  "When to use",
  "Components",
  "Anatomy",
  "States",
  "Accessibility",
  "Do and don't",
  "Worked example",
];

/** Pages that are not patterns. */
const NOT_PATTERNS = new Set(["index.md", "TEMPLATE.md", "best-practices.md", "anti-patterns.md"]);

const FIRST_PATTERNS = [
  "forms.md",
  "destructive-confirmation.md",
  "data-table-with-filters.md",
  "feedback.md",
];

const componentFolders = new Set(
  readdirSync(join(root, "src", "components"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
);

function headings(markdown: string): string[] {
  return [...markdown.matchAll(/^## (.+)$/gm)].map((match) => match[1] ?? "");
}

const patternFiles = existsSync(patternsDir)
  ? readdirSync(patternsDir).filter((file) => file.endsWith(".md") && !NOT_PATTERNS.has(file))
  : [];

describe("pattern guidance (#11926)", () => {
  it("has the template, index, best-practices and anti-patterns pages", () => {
    for (const page of ["TEMPLATE.md", "index.md", "best-practices.md", "anti-patterns.md"]) {
      expect(existsSync(join(patternsDir, page)), page).toBe(true);
    }
  });

  it("ships the first four patterns", () => {
    expect(patternFiles).toEqual(expect.arrayContaining(FIRST_PATTERNS));
  });

  it("makes the template list every required section", () => {
    const template = readFileSync(join(patternsDir, "TEMPLATE.md"), "utf8");
    expect(headings(template)).toEqual(REQUIRED_SECTIONS);
  });

  it.each(FIRST_PATTERNS)("%s has every required section", (file) => {
    const page = readFileSync(join(patternsDir, file), "utf8");
    const found = headings(page);
    expect(REQUIRED_SECTIONS.filter((section) => !found.includes(section))).toEqual([]);
  });

  it("checks every pattern page, not only the first four", () => {
    for (const file of patternFiles) {
      const found = headings(readFileSync(join(patternsDir, file), "utf8"));
      expect(
        REQUIRED_SECTIONS.filter((section) => !found.includes(section)),
        file
      ).toEqual([]);
    }
  });

  it("gives each pattern a worked example built from real components", () => {
    for (const file of patternFiles) {
      const page = readFileSync(join(patternsDir, file), "utf8");
      const block = /```tsx\n([\s\S]*?)```/.exec(page)?.[1] ?? "";
      expect(block.length, file).toBeGreaterThan(0);
      const imported = /import \{([^}]+)\} from "@mattbutlerengineering\/rialto"/.exec(block)?.[1];
      expect(imported, `${file} imports from rialto`).toBeDefined();
      const names = (imported ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter((name) => /^[A-Z]/.test(name));
      // Hooks and types are lower case or end in Props; components match a folder name.
      const missing = names.filter((name) => !componentFolders.has(name) && name !== "RadioGroup");
      expect(missing, file).toEqual([]);
    }
  });

  it("covers the best-practice topics", () => {
    const page = readFileSync(join(patternsDir, "best-practices.md"), "utf8").toLowerCase();
    for (const topic of ["composition", "tokens", "accessibility", "responsive", "content"]) {
      expect(page, topic).toContain(`## ${topic}`);
    }
  });

  it("links the guidance from rialto CLAUDE.md and ui-quality.md", () => {
    const claude = readFileSync(join(root, "CLAUDE.md"), "utf8");
    const quality = readFileSync(join(repo, ".claude", "rules", "ui-quality.md"), "utf8");
    expect(claude).toContain("docs/patterns/index.md");
    expect(quality).toContain("docs/patterns/index.md");
  });
});
