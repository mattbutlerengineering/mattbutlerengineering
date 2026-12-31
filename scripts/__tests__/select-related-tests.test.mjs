/**
 * Contract of the related-test selector (#15041): when in doubt it returns `full`,
 * because a test it leaves out is a failure nobody sees.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  listVitestFiles,
  createReachCheck,
  mustAlwaysRun,
  selectRelatedTests,
  summarizeRun,
} from "../select-related-tests.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const PACKAGES = [
  { name: "@x/types", dir: "packages/types", deps: [] },
  { name: "@x/client", dir: "packages/client", deps: ["@x/types"] },
  { name: "@x/app", dir: "apps/app", deps: ["@x/client"] },
  { name: "@x/scripts", dir: "scripts", deps: [] },
];
const TESTS = {
  "apps/app": ["apps/app/src/a.test.ts", "apps/app/src/b.test.ts", "apps/app/src/reads.test.ts"],
};

function select(paths, overrides = {}) {
  return selectRelatedTests({
    changes: paths.map((path) => (typeof path === "string" ? { path, status: "M" } : path)),
    packages: PACKAGES,
    listTests: async (pkg, { related }) =>
      related ? [`${pkg.dir}/src/a.test.ts`] : (TESTS[pkg.dir] ?? [`${pkg.dir}/src/a.test.ts`]),
    reachesUnfollowed: (file) => file.includes("reads"),
    ...overrides,
  });
}
const forPackage = async (name, ...args) =>
  (await select(...args)).find((entry) => entry.package === name);

describe("selectRelatedTests", () => {
  it("returns the related tests plus the ones the import graph cannot follow", async () => {
    expect(await forPackage("@x/app", ["apps/app/src/a.ts"])).toEqual({
      package: "@x/app",
      mode: "files",
      files: ["apps/app/src/a.test.ts"],
      alwaysRun: ["apps/app/src/reads.test.ts"],
    });
  });

  it.each([
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "package.json",
    "turbo.json",
    "tsconfig.base.json",
    ".nvmrc",
    ".npmrc",
    "patches/vitest.patch",
  ])("runs every package in full when %s changes", async (path) => {
    const selection = await select([path]);
    expect(selection.map((entry) => entry.mode)).toEqual(PACKAGES.map(() => "full"));
  });

  it.each([
    "apps/app/package.json",
    "apps/app/turbo.json",
    "apps/app/tsconfig.json",
    "apps/app/vitest.config.ts",
    "apps/app/vitest.shard-sequencer.js",
    "apps/app/vite.config.ts",
    "apps/app/src/test/setup.ts",
    "apps/app/src/setupTests.ts",
    "apps/app/src/test-setup.ts",
    "apps/app/prisma/schema.prisma",
    "apps/app/src/__snapshots__/a.test.ts.snap",
    "apps/app/.env.test",
  ])("runs the package in full, and only it, when %s changes", async (path) => {
    const selection = await select([path]);
    expect(
      selection.filter((entry) => entry.mode === "full").map((entry) => entry.package)
    ).toEqual(["@x/app"]);
  });

  it("runs a package in full when a workspace package it depends on changes, however far away", async () => {
    const selection = await select(["packages/types/src/index.ts"]);
    expect(Object.fromEntries(selection.map((entry) => [entry.package, entry.mode]))).toEqual({
      "@x/types": "files",
      "@x/client": "full",
      "@x/app": "full",
      "@x/scripts": "files",
    });
  });

  it("runs the package in full when a source file is deleted, which the graph can no longer see", async () => {
    const gone = { path: "apps/app/src/a.ts", status: "D" };
    expect(await forPackage("@x/app", [gone])).toMatchObject({ mode: "full" });
  });

  it("does not run in full for a deleted test", async () => {
    const gone = { path: "apps/app/src/old.test.ts", status: "D" };
    expect(await forPackage("@x/app", [gone])).toMatchObject({ mode: "files" });
  });

  it("does not match a package by a shared name prefix", async () => {
    expect(await forPackage("@x/app", ["apps/app-two/package.json"])).toMatchObject({
      mode: "files",
    });
  });

  it.each([
    ["the test list fails", { listTests: () => Promise.reject(new Error("vitest crashed")) }],
    [
      "a test cannot be read",
      {
        reachesUnfollowed: () => {
          throw new Error("unreadable");
        },
      },
    ],
    ["the package reports no tests at all", { listTests: async () => [] }],
  ])("runs the package in full when %s", async (_name, overrides) => {
    expect(await forPackage("@x/app", ["apps/app/src/a.ts"], overrides)).toMatchObject({
      mode: "full",
      reason: expect.stringMatching(/\S/),
    });
  });
});

describe("selectRelatedTests for a suite Vitest does not run", () => {
  it("always runs it in full", async () => {
    const pkg = { name: "@x/plugin", dir: "plugins/p", deps: [], vitest: false };
    const [entry] = await select(["plugins/p/a.js"], { packages: [pkg], listTests: undefined });
    expect(entry).toMatchObject({ package: "@x/plugin", mode: "full" });
  });
});

describe("createReachCheck", () => {
  const FILES = {
    "app/src/direct.test.ts": 'import { readFileSync } from "node:fs";',
    "app/src/plain.test.tsx": 'import { Plain } from "./Plain.js";',
    "app/src/Plain.tsx": 'import "./Plain.module.css";\nimport { loop } from "./loop";',
    "app/src/loop.ts": 'export { Plain } from "./Plain.js";\nexport const loop = 1;',
    "app/src/helper.test.ts": 'import { scan } from "./test/index.js";',
    "app/src/test/index.ts": 'export * from "../style-scan.js";',
    "app/src/style-scan.ts": 'import { readdirSync } from "node:fs";',
    "app/src/lazy.test.ts": 'const m = await import("./style-scan");',
    "app/src/alias.test.ts": 'import { scan } from "@/style-scan";',
  };
  const reaches = createReachCheck({
    read: (file) => FILES[file],
    exists: (file) => file in FILES,
  });

  it.each([
    ["the test itself reads files", "app/src/direct.test.ts", true],
    ["a helper two imports away reads files", "app/src/helper.test.ts", true],
    ["a helper is imported at run time", "app/src/lazy.test.ts", true],
    ["a helper is imported through the @/ alias", "app/src/alias.test.ts", true],
    ["nothing it imports does, even with an import cycle", "app/src/plain.test.tsx", false],
  ])("when %s", (_name, file, expected) => {
    expect(reaches(file)).toBe(expected);
  });
});

describe("mustAlwaysRun", () => {
  it.each([
    'import { readFileSync } from "node:fs";',
    'import fs from "fs";',
    'import { readFile } from "node:fs/promises";',
    'import { execFileSync } from "node:child_process";',
    'import { Worker } from "node:worker_threads";',
    'const { existsSync } = await import("node:fs");',
    'const fs = require("fs");',
    "const pages = import.meta.glob('./pages/*.tsx');",
    "const here = new URL('.', import.meta.url);",
    "const dir = __dirname;",
    "const root = process.cwd();",
    "await import(path);",
    "await import(`./locales/${locale}.json`);",
    "vi.importActual(modulePath);",
    'import css from "./Button.module.css?raw";',
  ])("is true for %s", (source) => {
    expect(mustAlwaysRun(source)).toBe(true);
  });

  it.each([
    'import { add } from "./add.js";',
    'const { add } = await import("./add.js");',
    'await vi.importActual<typeof import("./add.js")>("./add.js");',
    "const mod = await import(\n  './add.js'\n);",
  ])("is false for %s", (source) => {
    expect(mustAlwaysRun(source)).toBe(false);
  });
});

describe("summarizeRun", () => {
  const suite = (
    name,
    { failures = 0, errors = 0, time = 1, at = "2026-12-30T07:10:00.000Z" } = {}
  ) =>
    `<testsuite name="${name}" timestamp="${at}" hostname="vm" tests="2" failures="${failures}" errors="${errors}" skipped="0" time="${time}"></testsuite>`;
  const pkg = PACKAGES[2];
  const since = Date.parse("2026-12-30T07:00:00.000Z");
  const files = {
    package: "@x/app",
    mode: "files",
    files: ["apps/app/src/a.test.ts"],
    alwaysRun: ["apps/app/src/reads.test.ts"],
  };

  it("reports a failure outside the selection as a miss, and the seconds of the tests left out", () => {
    const xml = [
      suite("src/a.test.ts", { failures: 1, time: 3 }),
      suite("src/reads.test.ts", { time: 4 }),
      suite("src/b.test.ts", { errors: 1, time: 5 }),
      suite("src/c.test.ts", { time: 6 }),
    ].join("\n");
    expect(summarizeRun({ pkg, xml, since, selection: files })).toEqual({
      package: "@x/app",
      mode: "files",
      selected: 2,
      ran: 4,
      seconds: 18,
      skippableSeconds: 11,
      failed: ["apps/app/src/a.test.ts", "apps/app/src/b.test.ts"],
      misses: ["apps/app/src/b.test.ts"],
      unhandledErrors: 0,
    });
  });

  it("counts errors Vitest could not tie to a test file, but not as a missed test", () => {
    const xml = suite("src/a.test.ts") + suite("vitest unhandled errors", { errors: 2 });
    expect(summarizeRun({ pkg, xml, since, selection: files })).toMatchObject({
      ran: 1,
      failed: [],
      misses: [],
      unhandledErrors: 2,
    });
  });

  it("has nothing to skip or miss in a full run", () => {
    const xml = suite("src/b.test.ts", { failures: 1, time: 5 });
    const selection = { package: "@x/app", mode: "full", reason: "package.json changed" };
    expect(summarizeRun({ pkg, xml, since, selection })).toMatchObject({
      mode: "full",
      reason: "package.json changed",
      skippableSeconds: 0,
      failed: ["apps/app/src/b.test.ts"],
      misses: [],
    });
  });

  it("ignores a report replayed from the cache, which did not run here", () => {
    const xml = suite("src/b.test.ts", { failures: 1, at: "2026-12-29T07:10:00.000Z" });
    expect(summarizeRun({ pkg, xml, since, selection: files })).toBeNull();
  });

  it("reads the scripts suite's names from the repo root, where that suite runs", () => {
    const xml = suite("scripts/__tests__/x.test.mjs", { failures: 1 });
    const selection = { package: "@x/scripts", mode: "files", files: [], alwaysRun: [] };
    expect(summarizeRun({ pkg: PACKAGES[3], xml, since, selection }).misses).toEqual([
      "scripts/__tests__/x.test.mjs",
    ]);
  });
});

describe("listVitestFiles against the installed Vitest", () => {
  it("lists only the tests that import a changed file", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "related-tests-")));
    const git = (...args) => {
      const result = spawnSync(
        "git",
        ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
        { encoding: "utf8" }
      );
      if (result.status !== 0) throw new Error(result.stderr);
    };
    try {
      mkdirSync(join(dir, "packages/p/src"), { recursive: true });
      symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
      const write = (path, text) => writeFileSync(join(dir, path), text);
      write(".gitignore", "node_modules\n");
      write("packages/p/package.json", '{ "name": "p", "type": "module" }');
      write(
        "packages/p/vitest.config.mjs",
        'export default { test: { include: ["src/**/*.test.js"] } };'
      );
      for (const name of ["a", "b"]) {
        write(`packages/p/src/${name}.js`, "export const value = 1;\n");
        write(
          `packages/p/src/${name}.test.js`,
          `import { expect, it } from "vitest";\nimport { value } from "./${name}.js";\nit("works", () => expect(value).toBe(1));\n`
        );
      }
      git("init", "--initial-branch=main");
      git("add", "-A");
      git("commit", "-m", "base");
      write("packages/p/src/a.js", "export const value = 2;\n");
      git("commit", "-am", "change");

      const pkg = { name: "p", dir: "packages/p", deps: [] };
      expect(await listVitestFiles(pkg, { root: dir })).toEqual([
        "packages/p/src/a.test.js",
        "packages/p/src/b.test.js",
      ]);
      expect(await listVitestFiles(pkg, { root: dir, base: "HEAD~1" })).toEqual([
        "packages/p/src/a.test.js",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
