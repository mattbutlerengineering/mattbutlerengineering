import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fitness guard for the closure verbs (#11404, #11430). The raw transactions answer with the work
 * still owed after commit (`postCommit`, `notice`); a route that calls one can drop it. Routes go
 * through `fastify.services`, built by `closure-verbs.ts`. Type imports are fine.
 */
const RAW_COMMITS = new Set(["createClosure", "createClosures", "reopenClosure", "setTonight"]);

const routesDir = dirname(fileURLToPath(import.meta.url));

const FROM_RE =
  /\b(?:import|export)\b([^;'"]*?)\bfrom\s*["'][^"']*\/(?:closure|tonight)-command\.js["']/g;
// Strings are matched too, and kept, so a `/*` inside one never opens a comment.
const STRING_OR_COMMENT_RE =
  /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/.*/g;
const DYNAMIC_RE = /\bimport\s*\(\s*["'][^"']*\/(?:closure|tonight)-command\.js["']\s*\)/g;

/** The ways a source file reaches a raw transaction at value level. */
function rawCommitImports(source: string): string[] {
  const found: string[] = [];
  const code = source.replace(STRING_OR_COMMENT_RE, "$1 ");
  for (const match of code.matchAll(FROM_RE)) {
    const clause = (match[1] ?? "").trim();
    if (/^type\b/.test(clause)) continue; // `import type { ... }`
    if (clause.includes("*")) found.push("*");
    for (const specifier of (/\{([^}]*)\}/.exec(clause)?.[1] ?? "").split(",")) {
      const imported = specifier.trim().split(/\s+as\s+/)[0] ?? "";
      if (RAW_COMMITS.has(imported)) found.push(imported); // inline `type X` never matches
    }
  }
  // `typeof import("...")` is a type; any other dynamic import hands over every export.
  for (const match of code.matchAll(DYNAMIC_RE)) {
    if (!/typeof\s+$/.test(code.slice(0, match.index))) found.push("import()");
  }
  return found;
}

describe("rawCommitImports", () => {
  it.each([
    [
      `import {\n  createClosure,\n  setTonight as tonight,\n} from "../services/closure-command.js";`,
      ["createClosure", "setTonight"],
    ],
    [`export { reopenClosure } from "../services/closure-command.js";`, ["reopenClosure"]],
    [`import * as commands from "../services/tonight-command.js";`, ["*"]],
    [`export * from "../services/closure-command.js";`, ["*"]],
    [`const c = await import("../services/closure-command.js");`, ["import()"]],
    [
      `import {\n  // the single one\n  createClosure,\n  /* tonight */ setTonight,\n} from "../services/closure-command.js";`,
      ["createClosure", "setTonight"],
    ],
    [
      `import {\n  // don't batch; yet\n  reopenClosure, // "one"\n} from "../services/closure-command.js";`,
      ["reopenClosure"],
    ],
    [
      `const url = "/api/*";\nimport { setTonight } from "../services/tonight-command.js"; /* x */`,
      ["setTonight"],
    ],
  ])("flags %s", (source, expected) => {
    expect(rawCommitImports(source)).toEqual(expected);
  });

  it.each([
    `import type { createClosure } from "../services/closure-command.js";`,
    `import { type setTonight, endTonight } from "../services/tonight-command.js";`,
    `type Create = typeof import("../services/closure-command.js");`,
    `import { moveTarget } from "../services/closure-command-plan.js";`,
    `import { /* not createClosure, */ endTonight } from "../services/tonight-command.js";`,
  ])("allows %s", (source) => {
    expect(rawCommitImports(source)).toEqual([]);
  });
});

describe("route files use the closure verbs, not the raw transactions", () => {
  const routeFiles = readdirSync(routesDir, { recursive: true, encoding: "utf8" }).filter(
    (name) => name.endsWith(".ts") && !/\.(test|spec)\.ts$/.test(name)
  );

  it("finds the route files", () => {
    expect(routeFiles).toEqual(expect.arrayContaining(["closures.ts", "tonight.ts"]));
  });

  it.each(routeFiles)("%s imports no raw closure transaction", (name) => {
    const source = readFileSync(join(routesDir, name), "utf8");
    expect(rawCommitImports(source)).toEqual([]);
  });
});
