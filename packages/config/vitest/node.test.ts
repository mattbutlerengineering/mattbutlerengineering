import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineVitestConfig, requiresIsolation } from "./node.js";

const tempDirs: string[] = [];

function makeTempPkg(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "vitest-node-split-"));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  return dir;
}

afterEach(() => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("defineVitestConfig (node preset)", () => {
  it("applies the given coverage thresholds", () => {
    const config = defineVitestConfig({
      include: ["src/**/*.test.ts"],
      coverage: {
        include: ["src/**/*.ts"],
        exclude: ["src/**/*.test.ts", "src/index.ts"],
        thresholds: { lines: 85, branches: 75, functions: 85, statements: 85 },
      },
    });

    expect(config.test?.coverage?.thresholds).toEqual({
      lines: 85,
      branches: 75,
      functions: 85,
      statements: 85,
    });
  });

  it("defaults environment to node and globals to true", () => {
    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });

    expect(config.test?.environment).toBe("node");
    expect(config.test?.globals).toBe(true);
  });

  it("allows overriding globals to false", () => {
    const config = defineVitestConfig({
      globals: false,
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });

    expect(config.test?.globals).toBe(false);
  });

  it("omits test.include when not provided", () => {
    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });

    expect(config.test?.include).toBeUndefined();
  });

  it("sets test.include when provided", () => {
    const config = defineVitestConfig({
      include: ["**/*.test.ts"],
      coverage: { include: ["**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });

    expect(config.test?.include).toEqual(["**/*.test.ts"]);
  });

  it("defaults coverage provider to v8 and reporter to text/json/html off CI", () => {
    vi.stubEnv("CI", undefined);

    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });

    expect(config.test?.coverage?.provider).toBe("v8");
    expect(config.test?.coverage?.reporter).toEqual(["text", "json", "html"]);
  });

  /**
   * The html report is a browsable site of one page per covered source file. CI reads none
   * of it: the coverage artifact upload, the codecov upload and both coverage gates in
   * `ci.yml` name `coverage/coverage-final.json` only. Writing it anyway cost 14s of
   * `apps/hospitality`'s coverage run alone (#10009).
   */
  it("drops the html coverage report under CI, where nothing reads it", () => {
    vi.stubEnv("CI", "true");

    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });

    expect(config.test?.coverage?.provider).toBe("v8");
    expect(config.test?.coverage?.reporter).toEqual(["text", "json"]);
  });

  it("keeps an explicit reporter under CI", () => {
    vi.stubEnv("CI", "true");

    const config = defineVitestConfig({
      coverage: {
        include: ["src/**/*.ts"],
        exclude: [],
        thresholds: { lines: 80 },
        reporter: ["text", "json", "html"],
      },
    });

    expect(config.test?.coverage?.reporter).toEqual(["text", "json", "html"]);
  });

  it("allows overriding the coverage reporter", () => {
    const config = defineVitestConfig({
      coverage: {
        include: ["src/**/*.ts"],
        exclude: [],
        thresholds: { lines: 80 },
        reporter: ["text", "json", "json-summary"],
      },
    });

    expect(config.test?.coverage?.reporter).toEqual(["text", "json", "json-summary"]);
  });

  it("preserves partial coverage thresholds (missing fields omitted)", () => {
    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });

    expect(config.test?.coverage?.thresholds).toEqual({ lines: 80 });
  });

  it("deep-merges extend for extra test config (setupFiles, env)", () => {
    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
      extend: {
        test: {
          setupFiles: ["./setup.ts"],
          env: { FOO: "bar" },
        },
      },
    });

    expect(config.test?.setupFiles).toEqual(["./setup.ts"]);
    expect(config.test?.env).toEqual({ FOO: "bar" });
    expect(config.test?.coverage?.thresholds).toEqual({ lines: 80 });
  });

  it("enables the default + junit reporters with a test-results.xml output file", () => {
    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });

    expect(config.test?.reporters).toEqual(["default", "junit"]);
    expect(config.test?.outputFile).toEqual({ junit: "test-results/junit.xml" });
  });

  it("merges extend for vite-level config (resolve.alias)", () => {
    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
      extend: {
        resolve: { alias: { "@": "/abs/src" } },
      },
    });

    expect(config.resolve?.alias).toEqual({ "@": "/abs/src" });
  });
});

describe("requiresIsolation", () => {
  it("treats plain unit tests and tests with restored timers/spies as shareable", () => {
    expect(requiresIsolation('it("adds", () => expect(1 + 1).toBe(2));')).toBe(false);
    expect(requiresIsolation("vi.useFakeTimers(); afterEach(() => vi.useRealTimers());")).toBe(
      false
    );
    expect(requiresIsolation("vi.spyOn(obj, 'fn'); afterEach(() => vi.restoreAllMocks());")).toBe(
      false
    );
  });

  it.each([
    ["integration suffix", 'it("db", () => {});', "src/routes/rls.integration.test.ts"],
    ["vi.mock", 'vi.mock("./db.js", () => ({}));', "src/a.test.ts"],
    ["vi.doMock", 'vi.doMock("./db.js", () => ({}));', "src/a.test.ts"],
    ["vi.resetModules", "vi.resetModules();", "src/a.test.ts"],
    ["vi.stubEnv", 'vi.stubEnv("FOO", "bar");', "src/a.test.ts"],
    ["vi.stubGlobal", 'vi.stubGlobal("fetch", fn);', "src/a.test.ts"],
    ["vi.hoisted", "const x = vi.hoisted(() => vi.fn());", "src/a.test.ts"],
    ["process.env", "const v = process.env.FOO;", "src/a.test.ts"],
    ["process.chdir", 'process.chdir("/tmp");', "src/a.test.ts"],
    ["globalThis", "globalThis.foo = 1;", "src/a.test.ts"],
    ["unrestored fake timers", "vi.useFakeTimers();", "src/a.test.ts"],
    ["unrestored spyOn", 'vi.spyOn(console, "log");', "src/a.test.ts"],
  ])("requires isolation for %s", (_label, source, relPath) => {
    expect(requiresIsolation(source, relPath)).toBe(true);
  });
});

describe("defineVitestConfig splitPureIsolationDir", () => {
  it("splits pure unit tests into a shared (isolate:false) project and keeps mocked/stateful tests isolated", () => {
    const dir = makeTempPkg({
      "src/pure.test.ts": 'it("pure", () => expect(1).toBe(1));\n',
      "src/mocked.test.ts": 'vi.mock("./db.js", () => ({}));\n',
      "src/env.test.ts": "const x = process.env.NODE_ENV;\n",
      "src/rls.integration.test.ts": 'it("rls", () => {});\n',
      "evals/check.test.ts": 'it("eval", () => expect(true).toBe(true));\n',
      "src/helper.ts": "export const x = 1;\n",
      "node_modules/pkg/ignored.test.ts": 'it("ignored", () => {});\n',
    });

    const config = defineVitestConfig({
      include: ["src/**/*.test.ts", "evals/**/*.test.ts"],
      splitPureIsolationDir: dir,
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
      extend: {
        test: {
          setupFiles: ["/abs/setup.ts"],
          env: { FOO: "bar" },
          maxWorkers: 6,
        },
      },
    });

    // Root preserves scalars for Stryker spreads and pin tests.
    expect(config.test?.setupFiles).toEqual(["/abs/setup.ts"]);
    expect(config.test?.env).toEqual({ FOO: "bar" });
    expect(config.test?.maxWorkers).toBe(6);

    const projects = config.test?.projects as Array<{
      extends?: boolean;
      test?: {
        name?: string;
        isolate?: boolean;
        include?: string[];
        exclude?: string[];
        setupFiles?: string[];
        maxWorkers?: number;
      };
    }>;
    expect(projects).toHaveLength(2);

    const [isolated, shared] = projects;
    expect(isolated?.extends).toBe(false);
    expect(isolated?.test?.name).toBe("isolated");
    expect(isolated?.test?.isolate).toBe(true);
    expect(isolated?.test?.include).toEqual(["src/**/*.test.ts", "evals/**/*.test.ts"]);
    expect(isolated?.test?.exclude).toContain("src/pure.test.ts");
    expect(isolated?.test?.exclude).toContain("evals/check.test.ts");
    expect(isolated?.test?.exclude).not.toContain("src/mocked.test.ts");
    expect(isolated?.test?.setupFiles).toEqual(["/abs/setup.ts"]);
    expect(isolated?.test?.maxWorkers).toBe(6);

    expect(shared?.extends).toBe(false);
    expect(shared?.test?.name).toBe("shared");
    expect(shared?.test?.isolate).toBe(false);
    expect(shared?.test?.include).toEqual(["evals/check.test.ts", "src/pure.test.ts"]);
    expect(shared?.test?.setupFiles).toEqual(["/abs/setup.ts"]);
    expect(shared?.test?.maxWorkers).toBe(6);
  });

  it("falls back to a single isolated config when no pure files exist and skips missing/ignored dirs", () => {
    const dir = makeTempPkg({
      "src/mocked.test.ts": 'vi.mock("./db.js", () => ({}));\n',
      "src/generated/pure.test.ts": 'it("gen", () => {});\n',
    });

    const config = defineVitestConfig({
      include: ["src/**/*.test.ts", "missing/**/*.test.ts"],
      splitPureIsolationDir: dir,
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });

    expect(config.test?.projects).toBeUndefined();
    expect(config.test?.include).toEqual(["src/**/*.test.ts", "missing/**/*.test.ts"]);
  });

  it("supports root-level include globs without a directory prefix", () => {
    const dir = makeTempPkg({
      "unit.test.ts": 'it("ok", () => expect(1).toBe(1));\n',
      "node_modules/dep/skip.test.ts": 'it("skip", () => {});\n',
    });

    const config = defineVitestConfig({
      include: ["**/*.test.ts"],
      splitPureIsolationDir: dir,
      coverage: { include: ["**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });

    const projects = config.test?.projects as Array<{
      test?: { name?: string; include?: string[] };
    }>;
    expect(projects.find((p) => p.test?.name === "shared")?.test?.include).toEqual([
      "unit.test.ts",
    ]);
  });
});
