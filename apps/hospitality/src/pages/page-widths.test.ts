import { describe, expect, it } from "vitest";

/** ADR-086 rule 3: a page's header and body take one width, in every state the page renders. */
const SOURCES = import.meta.glob<string>(["./*Page.tsx", "../components/availability/*Page.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** An opening tag's own attributes: nested expressions, such as the `aside`, are left out. */
function ownAttributes(source: string, start: number): string {
  let depth = 0;
  let own = "";
  for (const char of source.slice(start)) {
    if (char === "}") depth -= 1;
    if (depth === 0 && char === ">") return own;
    if (depth === 0) own += char;
    if (char === "{") depth += 1;
  }
  return own;
}

/** Every width the tag is given. `{}` stands for an expression. */
const widths = (source: string, tag: string) => [
  ...new Set(
    [...source.matchAll(new RegExp(`<${tag}\\b`, "g"))].map(
      ({ index }) => /\swidth=(\S+)/.exec(ownAttributes(source, index))?.[1] ?? '"full"'
    )
  ),
];

const pages = Object.entries(SOURCES).filter(([, source]) => source.includes("<PageBody"));

describe("ADR-086 page widths", () => {
  it("finds the pages that set a width", () => {
    const capped = pages.filter(([, source]) => !widths(source, "PageBody").includes('"full"'));
    expect(capped.map(([file]) => file)).toContain("./SettingsPage.tsx");
  });

  it.each(pages)("%s gives its header and body the same width", (_file, source) => {
    expect(widths(source, "PageHeader")).toEqual(widths(source, "PageBody"));
  });
});
