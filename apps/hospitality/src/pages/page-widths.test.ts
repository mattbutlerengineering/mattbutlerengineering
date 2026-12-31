import { describe, expect, it } from "vitest";

/** ADR-086 rule 3: a page's header and body take one width, in every state the page renders. */
const SOURCES = import.meta.glob<string>(["./*Page.tsx", "../components/availability/*Page.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** An opening tag's own attributes. An expression that holds elements, such as `aside`, reads `{}`. */
function ownAttributes(source: string, start: number): string {
  let depth = 0;
  let own = "";
  let expression = "";
  for (const char of source.slice(start)) {
    if (char === "}") depth -= 1;
    if (depth === 0 && char === "}") {
      own += expression.includes("<") ? "{" : `{${expression}`;
      expression = "";
    }
    if (depth === 0 && char === ">") return own;
    if (depth > 0) expression += char;
    else if (char !== "{") own += char;
    if (char === "{") depth += 1;
  }
  return own;
}

/** The width each use of the tag is given, in the order the file writes them. */
const widths = (source: string, tag: string) =>
  [...source.matchAll(new RegExp(`<${tag}\\b`, "g"))].map(
    ({ index }) => /\swidth=(\S+)/.exec(ownAttributes(source, index))?.[1] ?? '"full"'
  );

const pages = Object.entries(SOURCES).filter(([, source]) => source.includes("<PageBody"));

describe("ADR-086 page widths", () => {
  it("finds the pages that set a width", () => {
    const capped = pages.filter(([, source]) => !widths(source, "PageBody").includes('"full"'));
    expect(capped.map(([file]) => file)).toContain("./SettingsPage.tsx");
  });

  it.each(pages)("%s gives its header and body the same width", (_file, source) => {
    const headers = widths(source, "PageHeader");
    const bodies = widths(source, "PageBody");
    // One header shared by several states has no body to pair with, so only the widths are compared.
    if (headers.length === bodies.length) expect(headers).toEqual(bodies);
    else expect(new Set(headers)).toEqual(new Set(bodies));
  });
});
