import { describe, expect, it } from "vitest";
import { globSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

/**
 * `E2E_IRRELEVANT_PATTERNS` in `e2e-changed-suites.mjs` lets a diff whose only
 * paths are vitest configs or `*-test-helpers.*` / `*-test-fixtures.*` modules
 * skip the advisory E2E suites (#10009). Narrowing that gate is the direction
 * it deliberately does not fail in (#9834), so the precondition cannot be a
 * sentence in a doc comment: it has to fail a test the moment it stops holding.
 *
 * The precondition is that nothing the suites execute reads such a file. A
 * vitest config is loaded by vitest; a helper module is imported by test files.
 * Neither reaches a built app or service, because vite and `tsconfig.build.json`
 * only pull in what the entry points import.
 *
 * So: if a shipped module ever imports one, the gate would start skipping E2E
 * for a diff that really can change what the suites execute. This guard fails
 * then, and the fix is to rename the module out of the helper suffix (or drop
 * the import), never to widen the allowance below.
 */
/**
 * Every tracked code file inside the ten trees `E2E_SUITE_FILTERS` matches, not only the
 * `src/` ones: a build-time generator under `packages/rialto/scripts/` writes committed
 * CSS, `.storybook/` configures the Storybook the visual suite renders, and a Prisma seed
 * runs against the database the E2E suites drive. Each glob is asserted non-vacuous below,
 * so a tree that moves or empties fails here instead of going quietly unscanned.
 */
const SOURCE_GLOBS = [
  "apps/*/src/**/*.ts",
  "apps/*/src/**/*.tsx",
  "apps/*/pwa/**/*.ts",
  "apps/*/scripts/**/*.mjs",
  "apps/*/*.ts",
  "packages/*/src/**/*.ts",
  "packages/*/src/**/*.tsx",
  "packages/*/scripts/**/*.ts",
  "packages/*/.storybook/**/*.ts",
  "packages/*/.storybook/**/*.tsx",
  "packages/*/*.ts",
  "services/*/src/**/*.ts",
  "services/*/prisma/*.ts",
  "services/*/*.ts",
  "infrastructure/*/*.ts",
  "infrastructure/*/*.js",
  "infrastructure/*/*.mjs",
  "tools/*/src/**/*.ts",
];

const IGNORED_DIRECTORIES = ["node_modules", "dist", "generated", "coverage", ".turbo"];

/**
 * Every import/export specifier and `vi.mock()` / `import()` argument in a file. Backticks
 * are in the quote class so a template literal (`` `./${name}-test-helpers.js` ``) is read
 * too; a trailing `?...` query is stripped by `specifiers()`, because vite's `?raw` and
 * `?url` suffixes are used in this repo and would otherwise defeat the `$` anchors below.
 */
const SPECIFIER = /(?:from|import|require|vi\.mock|vi\.doMock)\s*\(?\s*["'`]([^"'`]+)["'`]/g;

/** @param {string} source */
function specifiers(source) {
  return Array.from(source.matchAll(SPECIFIER), (match) => match[1].replace(/\?.*$/, ""));
}

const HELPER_MODULE = /-test-(helpers|fixtures)(\.[cm]?[jt]sx?)?$/;
const VITEST_FILE = /(^|\/)vitest\.[^/]+(\.[cm]?[jt]s)?$/;
const STORY_MODULE = /\.stories(\.[cm]?[jt]sx?)?$/;

/** Vitest config/helper files may import sibling vitest files (e.g. shard sequencer, stryker config). */
const VITEST_OWNED_FILE = /(^|\/)vitest\.[^/]+\.[cm]?[jt]s$/;
const STORY_FILE = /\.stories\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

const excludeIgnored = (path) => IGNORED_DIRECTORIES.some((part) => path.split("/").includes(part));

/** @type {Map<string, string[]> | undefined} */
let filesByGlobCache;
function filesByGlob() {
  if (!filesByGlobCache) {
    filesByGlobCache = new Map(
      SOURCE_GLOBS.map((pattern) => [
        pattern,
        globSync(pattern, { cwd: repoRoot, exclude: excludeIgnored }),
      ])
    );
  }
  return filesByGlobCache;
}

/** @type {string[] | undefined} */
let sourceFilesCache;
function sourceFiles() {
  sourceFilesCache ??= Array.from(filesByGlob().values()).flat();
  return sourceFilesCache;
}

/** @type {Array<{ relative: string, testOnly: boolean, imports: { helper: string[], vitestConfig: string[], story: string[] } }> | undefined} */
let scannedFilesCache;
function scannedFiles() {
  scannedFilesCache ??= sourceFiles().map((relative) => ({
    relative,
    testOnly: isTestOnly(relative),
    imports: forbiddenImports(readFileSync(join(repoRoot, relative), "utf8")),
  }));
  return scannedFilesCache;
}

/** A file that only vitest or Storybook ever loads, so importing a test/story helper from it is fine. */
function isTestOnly(path) {
  return (
    TEST_FILE.test(path) ||
    VITEST_OWNED_FILE.test(path) ||
    STORY_FILE.test(path) ||
    HELPER_MODULE.test(basename(path)) ||
    path.split("/").includes("__tests__")
  );
}

/** @returns {{ helper: string[], vitestConfig: string[], story: string[] }} the offending specifiers. */
export function forbiddenImports(source) {
  const found = specifiers(source);
  return {
    helper: found.filter((specifier) => HELPER_MODULE.test(specifier)),
    vitestConfig: found.filter((specifier) => VITEST_FILE.test(specifier)),
    story: found.filter((specifier) => STORY_MODULE.test(specifier)),
  };
}

describe("forbiddenImports", () => {
  it("finds a helper import, with or without an extension", () => {
    const source = [
      'import { a } from "./closure-api-test-helpers.js";',
      'import { b } from "../walk-test-fixtures";',
    ].join("\n");
    expect(forbiddenImports(source).helper).toHaveLength(2);
  });

  it("finds a helper behind a dynamic import and a vi.mock", () => {
    expect(forbiddenImports('await import("./x-test-helpers.js");').helper).toHaveLength(1);
    expect(forbiddenImports('vi.mock("./x-test-fixtures.js");').helper).toHaveLength(1);
  });

  it("finds a vitest config or helper import", () => {
    expect(forbiddenImports('import c from "./vitest.config.ts";').vitestConfig).toHaveLength(1);
    expect(
      forbiddenImports('import { BalancedShardSequencer } from "./vitest.shard-sequencer.js";')
        .vitestConfig
    ).toHaveLength(1);
  });

  it("finds a story module import", () => {
    expect(forbiddenImports('import * as stories from "./Button.stories.js";').story).toHaveLength(
      1
    );
  });

  it("sees through a vite query suffix, a template literal and a bare config name", () => {
    expect(forbiddenImports('import raw from "./x-test-fixtures.ts?raw";').helper).toHaveLength(1);
    expect(forbiddenImports("await import(`./${n}-test-helpers.js`);").helper).toHaveLength(1);
    expect(forbiddenImports('import c from "./vitest.config";').vitestConfig).toHaveLength(1);
  });

  it("does not fire on a neighbouring name", () => {
    const source = [
      'import { a } from "./helpers.js";',
      'import { b } from "./test-helpers-doc.js";',
      'import { c } from "./vite.config.ts";',
      'import { d } from "./fixtures.js";',
      'import { e } from "./stories.js";',
    ].join("\n");
    expect(forbiddenImports(source)).toEqual({ helper: [], vitestConfig: [], story: [] });
  });
});

describe("only vitest or Storybook reads the files the E2E gate now ignores", () => {
  it("no shipped module imports a test-helper, vitest file, or story module", () => {
    const offenders = scannedFiles()
      .filter(({ testOnly }) => !testOnly)
      .flatMap(({ relative, imports: { helper, vitestConfig, story } }) =>
        [...helper, ...vitestConfig, ...story].map((specifier) => `${relative} -> ${specifier}`)
      )
      .sort();

    expect(offenders).toEqual([]);
  });

  // An aggregate floor alone would survive one glob being dropped or mistyped: the others
  // still return thousands of paths, and an offender in the silent glob's tree would go
  // unseen. Assert each glob separately, then the floor.
  it.each(SOURCE_GLOBS)("scans the files matched by %s", (pattern) => {
    expect((filesByGlob().get(pattern) ?? []).length).toBeGreaterThan(0);
  });

  it("finds the sources it is meant to scan", () => {
    expect(sourceFiles().length).toBeGreaterThan(2000);
  });

  // Non-vacuity: the two classes exist and the scan really does reach their importers,
  // so an empty offender list means "none is shipped", not "none was looked at".
  it("the helper modules it protects exist, and test files do import them", () => {
    const helpers = sourceFiles().filter((relative) => HELPER_MODULE.test(basename(relative)));
    expect(helpers.length).toBeGreaterThan(0);

    const importers = scannedFiles().filter(
      ({ testOnly, imports }) => testOnly && imports.helper.length > 0
    );
    expect(importers.length).toBeGreaterThan(0);
    expect(importers.every(({ testOnly }) => testOnly)).toBe(true);
  });

  it("every file importing a vitest file is itself a vitest file or test", () => {
    const importers = scannedFiles().filter(({ imports }) => imports.vitestConfig.length > 0);
    expect(importers.length).toBeGreaterThan(0);
    expect(importers.filter(({ testOnly }) => !testOnly)).toEqual([]);
  });
});
