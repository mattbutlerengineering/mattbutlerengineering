import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/**
 * ADR-096: the subtle line is 1.54:1, so it must not be the only edge of something a person can
 * operate. A class that outlines itself with it and also answers the pointer or takes focus is such
 * a thing. This sees one class at a time; a container whose child is the control is for review.
 */
// The parser stylelint itself uses; it is not a dependency of the root package.
const require = createRequire(import.meta.url);
const postcss = createRequire(require.resolve("stylelint"))("postcss");

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** Classes with a hover or focus rule that are not themselves operated, and why. */
const NOT_OPERATED = new Map(
  [
    "apps/rialto-web/src/pages/OverviewPage.module.css .codeBlock",
    "apps/rialto-web/src/pages/components/CodeBlock.module.css .block",
    "packages/rialto/src/components/DataTable/DataTable.module.css .wrapper",
    "packages/rialto/src/components/Table/Table.module.css .wrapper",
  ].map((name) => [name, "a scroll region: focusable so a keyboard can scroll it"])
);

function operableWithSubtleEdge(css) {
  const outlined = new Set();
  const operable = new Set();
  postcss.parse(css).walkRules((rule) => {
    for (const selector of rule.selectors) {
      const [, name, state = ""] =
        /^\.([\w-]+)((?::[\w-]+(?:\([^)]*\))?|\[[^\]]*\])*)$/.exec(selector) ?? [];
      if (!name) continue;
      if (/:(?:hover|focus|active|disabled)/.test(state)) operable.add(name);
      rule.walkDecls((decl) => {
        if (decl.parent !== rule) return;
        if (decl.prop === "border" && decl.value.includes("--rialto-border-subtle") && !state) {
          outlined.add(name);
        }
        if (decl.prop === "cursor" && decl.value === "pointer") operable.add(name);
        if (decl.prop === "composes" && decl.value.includes("focusRing")) operable.add(name);
      });
    }
  });
  return [...outlined].filter((name) => operable.has(name));
}

describe("the subtle line (ADR-096)", () => {
  it.each([
    [".a { border: 1px solid var(--rialto-border-subtle); cursor: pointer; }", ["a"]],
    [
      ".a { border: 1px solid var(--rialto-border-subtle); } .a:focus-visible { outline: 0; }",
      ["a"],
    ],
    [".a { border: 1px solid var(--rialto-border); cursor: pointer; }", []],
    [".a { border: 1px solid var(--rialto-border-subtle); }", []],
  ])("in %s is flagged on %j", (css, expected) => {
    expect(operableWithSubtleEdge(css)).toEqual(expected);
  });

  it("outlines nothing that can be operated", () => {
    const files = execFileSync("git", ["ls-files", "apps/*.css", "packages/*.css"], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .filter((file) => file.includes("/src/"));
    const offenders = files.flatMap((file) =>
      operableWithSubtleEdge(readFileSync(join(ROOT, file), "utf8")).map(
        (name) => `${file} .${name}`
      )
    );
    expect(offenders.filter((offender) => !NOT_OPERATED.has(offender))).toEqual([]);
  });
});
