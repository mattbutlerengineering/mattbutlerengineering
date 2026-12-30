import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineVitestConfig, partitionPureVitestFiles, requiresTestIsolation } from "./node.js";
import { WARNING_GUARD_SETUP_FILE } from "./base.js";

afterEach(() => {
  vi.unstubAllEnvs();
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

  it("defaults testTimeout to 15000 and allows overriding via extend", () => {
    const defaulted = defineVitestConfig({
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
    });
    expect(defaulted.test?.testTimeout).toBe(15000);

    const overridden = defineVitestConfig({
      coverage: { include: ["src/**/*.ts"], exclude: [], thresholds: { lines: 80 } },
      extend: { test: { testTimeout: 30000 } },
    });
    expect(overridden.test?.testTimeout).toBe(30000);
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

    expect(config.test?.setupFiles).toEqual([WARNING_GUARD_SETUP_FILE, "./setup.ts"]);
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

describe("requiresTestIsolation", () => {
  it("returns false for pure stateless unit test source", () => {
    expect(
      requiresTestIsolation(
        "math.test.ts",
        'import { expect, it } from "vitest";\nit("adds", () => expect(1 + 1).toBe(2));\n'
      )
    ).toBe(false);
  });

  it.each([
    ["vi.mock", 'vi.mock("./db.js", () => ({}));'],
    ["vi.doMock", 'vi.doMock("./db.js", () => ({}));'],
    ["vi.resetModules", "vi.resetModules();"],
    ["vi.stubEnv", 'vi.stubEnv("FOO", "bar");'],
    ["vi.stubGlobal", 'vi.stubGlobal("fetch", fn);'],
    ["vi.useFakeTimers", "vi.useFakeTimers();"],
    ["vi.spyOn", 'vi.spyOn(obj, "fn");'],
    ["buildApp", "const app = await buildApp({ logger: false });"],
    ["Fastify(", "const app = Fastify({ logger: false });"],
    [".listen(", "await server.listen({ port: 0 });"],
    ["process.env", "const x = process.env.API_URL;"],
    ["globalThis.", "globalThis.fetch = mockFetch;"],
  ])("returns true when source uses %s", (_label, source) => {
    expect(requiresTestIsolation("sample.test.ts", source)).toBe(true);
  });

  it("always isolates .integration.test.ts files regardless of source", () => {
    expect(
      requiresTestIsolation("db.integration.test.ts", 'it("ok", () => expect(true).toBe(true));')
    ).toBe(true);
  });
});

describe("partitionPureVitestFiles", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("partitions nested pure and isolated test files while skipping dist and node_modules", () => {
    const root = mkdtempSync(join(tmpdir(), "partition-vitest-"));
    dirs.push(root);
    mkdirSync(join(root, "src/nested"), { recursive: true });
    mkdirSync(join(root, "src/dist"), { recursive: true });
    mkdirSync(join(root, "src/node_modules/pkg"), { recursive: true });

    writeFileSync(join(root, "src/pure.test.ts"), 'it("pure", () => expect(1).toBe(1));');
    writeFileSync(
      join(root, "src/nested/mocked.test.ts"),
      'vi.mock("./x.js", () => ({}));\nit("m", () => {});'
    );
    writeFileSync(
      join(root, "src/nested/rls.integration.test.ts"),
      'it("int", () => expect(1).toBe(1));'
    );
    writeFileSync(join(root, "src/not-a-test.ts"), "export const x = 1;");
    writeFileSync(join(root, "src/dist/ignored.test.ts"), "it('ignored', () => {});");
    writeFileSync(join(root, "src/node_modules/pkg/ignored.test.ts"), "it('ignored', () => {});");

    const result = partitionPureVitestFiles(root, ["src"]);

    expect(result.shared).toEqual(["src/pure.test.ts"]);
    expect(result.isolated.sort()).toEqual([
      "src/nested/mocked.test.ts",
      "src/nested/rls.integration.test.ts",
    ]);
  });

  it("partitions .test.js files when given a custom extensions list", () => {
    const root = mkdtempSync(join(tmpdir(), "partition-vitest-js-"));
    dirs.push(root);
    mkdirSync(join(root, "src"), { recursive: true });

    writeFileSync(join(root, "src/pure.test.js"), "it('pure', () => expect(1).toBe(1));");
    writeFileSync(
      join(root, "src/mocked.test.js"),
      "vi.stubGlobal('fetch', fn);\nit('m', () => {});"
    );
    writeFileSync(join(root, "src/pure.test.ts"), 'it("ts ignored", () => {});');

    const result = partitionPureVitestFiles(root, ["src"], [".test.js"]);

    expect(result.shared).toEqual(["src/pure.test.js"]);
    expect(result.isolated).toEqual(["src/mocked.test.js"]);
  });
});
