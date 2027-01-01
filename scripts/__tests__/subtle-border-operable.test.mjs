import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/**
 * ADR-096: the subtle line is 1.54:1, so it must not be the only edge of something a person can
 * operate. A class that outlines itself with it and also answers the pointer or takes focus is such
 * a thing. It follows `composes`. A class with no state of its own that is put on a link, and a container whose
 * child is the control, are for review.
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

/** What each class in a sheet draws and answers to, before any `composes` is followed. */
function classesOf(css) {
  const classes = new Map();
  postcss.parse(css).walkRules((rule) => {
    for (const selector of rule.selectors) {
      const [, name, state = ""] =
        /^\.([\w-]+)((?::[\w-]+(?:\([^)]*\))?|\[[^\]]*\])*)$/.exec(selector) ?? [];
      if (!name) continue;
      const entry = classes.get(name) ?? { operable: false, composes: [] };
      classes.set(name, entry);
      if (/:(?:hover|focus|active|disabled)/.test(state)) entry.operable = true;
      rule.each((decl) => {
        if (decl.type !== "decl") return;
        // A border inside an at-rule (forced colors, print) is not the one it rests with.
        if (/^border(?:-color)?$/.test(decl.prop) && !state && rule.parent.type === "root") {
          entry.subtle = decl.value.includes("--rialto-border-subtle");
        }
        if (decl.prop === "cursor" && decl.value === "pointer") entry.operable = true;
        if (decl.prop === "composes") {
          const [names, from] = decl.value.split(/\s+from\s+/);
          for (const other of names.trim().split(/\s+/)) {
            entry.composes.push({ name: other, from: from?.replace(/["']/g, "") });
            if (other === "focusRing") entry.operable = true;
          }
        }
      });
    }
  });
  return classes;
}

/**
 * Whether the class ends up with the subtle outline. Its own border wins over one composed in the
 * same sheet only: the order in which a bundle loads two sheets is not fixed, so a class cannot
 * override what it composes from another.
 */
function isSubtle(file, name, read) {
  const entry = classesOf(read(file)).get(name);
  if (!entry) return false;
  const [near, far] = [false, true].map((isFar) =>
    entry.composes
      .filter(({ from }) => Boolean(from) === isFar)
      .some((other) =>
        isSubtle(other.from ? join(dirname(file), other.from) : file, other.name, read)
      )
  );
  return far || (entry.subtle ?? near);
}

function operableWithSubtleEdge(file, read) {
  return [...classesOf(read(file))]
    .filter(([name, { operable }]) => operable && isSubtle(file, name, read))
    .map(([name]) => name);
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
    ['.a { composes: row from "./panel.css"; } .a:hover { color: red; }', ["a"]],
    ['.a { composes: linkRow from "./panel.css"; cursor: pointer; }', []],
    [
      '.a { composes: row from "./panel.css"; cursor: pointer; } @media (forced-colors: active) { .a { border: 1px solid CanvasText; } }',
      ["a"],
    ],
    [
      '.a { composes: row from "./panel.css"; border-color: var(--rialto-border); cursor: pointer; }',
      ["a"],
    ],
  ])("in %s is flagged on %j", (css, expected) => {
    const sheets = {
      "a.css": css,
      "panel.css":
        ".row { border: 1px solid var(--rialto-border-subtle); } .linkRow { composes: row; border-color: var(--rialto-border); }",
    };
    expect(operableWithSubtleEdge("a.css", (file) => sheets[file])).toEqual(expected);
  });

  it("outlines nothing that can be operated", () => {
    const files = execFileSync("git", ["ls-files", "apps/*.css", "packages/*.css"], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .filter((file) => file.includes("/src/"));
    const offenders = files.flatMap((file) =>
      operableWithSubtleEdge(file, (path) => readFileSync(join(ROOT, path), "utf8")).map(
        (name) => `${file} .${name}`
      )
    );
    expect(offenders.filter((offender) => !NOT_OPERATED.has(offender))).toEqual([]);
  });
});
