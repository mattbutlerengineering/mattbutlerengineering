import { describe, expect, it } from "vitest";
import { defineVitestConfig } from "./react.js";
import { WARNING_GUARD_SETUP_FILE } from "./base.js";

describe("defineVitestConfig (react preset)", () => {
  it("defaults environment to jsdom", () => {
    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
    });

    expect(config.test?.environment).toBe("jsdom");
  });

  it("defaults testTimeout to 15000 and propagates it into domInclude split projects", () => {
    const unsplit = defineVitestConfig({
      coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
    });
    expect(unsplit.test?.testTimeout).toBe(15000);

    const overridden = defineVitestConfig({
      coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
      extend: { test: { testTimeout: 30000 } },
    });
    expect(overridden.test?.testTimeout).toBe(30000);

    const splitDefault = defineVitestConfig({
      include: ["src/**/*.test.{ts,tsx}"],
      domInclude: ["src/**/*.test.tsx"],
      coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
    });
    for (const entry of splitDefault.test?.projects ?? []) {
      if (typeof entry === "object" && "test" in entry) {
        expect(entry.test?.testTimeout).toBe(15000);
      }
    }
  });

  it("includes the react plugin", () => {
    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
    });

    expect(Array.isArray(config.plugins)).toBe(true);
    expect(config.plugins?.length).toBeGreaterThan(0);
  });

  it("allows overriding environment to node (e.g. for auth package)", () => {
    const config = defineVitestConfig({
      environment: "node",
      coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 85 } },
    });

    expect(config.test?.environment).toBe("node");
  });

  it("applies coverage thresholds like the node preset", () => {
    const config = defineVitestConfig({
      coverage: {
        include: ["src/**/*.{ts,tsx}"],
        exclude: ["src/**/*.test.{ts,tsx}"],
        thresholds: { lines: 65, branches: 55, functions: 65, statements: 65 },
      },
    });

    expect(config.test?.coverage?.thresholds).toEqual({
      lines: 65,
      branches: 55,
      functions: 65,
      statements: 65,
    });
  });

  it("enables the default + junit reporters with a test-results.xml output file", () => {
    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
    });

    expect(config.test?.reporters).toEqual(["default", "junit"]);
    expect(config.test?.outputFile).toEqual({ junit: "test-results/junit.xml" });
  });

  it("deep-merges extend for top-level css config alongside the react plugin", () => {
    const config = defineVitestConfig({
      coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
      extend: {
        css: { modules: { localsConvention: "camelCase" } },
        test: { css: { modules: { classNameStrategy: "non-scoped" } } },
      },
    });

    expect(config.css).toEqual({ modules: { localsConvention: "camelCase" } });
    expect(config.test?.css).toEqual({ modules: { classNameStrategy: "non-scoped" } });
    expect(config.plugins?.length).toBeGreaterThan(0);
  });

  describe("domInclude", () => {
    const split = () =>
      defineVitestConfig({
        include: ["src/**/*.test.{ts,tsx}"],
        domInclude: ["src/**/*.test.tsx", "src/needs-dom.test.ts"],
        coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
        extend: {
          resolve: { alias: { "@": "/src" } },
          test: { testTimeout: 15000, setupFiles: ["./src/test/setup.ts"] },
        },
      });
    const project = (name: string) => {
      const found = split().test?.projects?.find(
        (entry) => typeof entry === "object" && "test" in entry && entry.test?.name === name
      );
      if (!found || typeof found !== "object" || !("test" in found)) {
        throw new Error(`no inline project named ${name}`);
      }
      return found;
    };

    it("leaves the config unsplit when omitted", () => {
      const config = defineVitestConfig({
        coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
      });

      expect(config.test?.projects).toBeUndefined();
    });

    it("keeps a caller's exclude in the node project", () => {
      const config = defineVitestConfig({
        include: ["src/**/*.test.{ts,tsx}"],
        domInclude: ["src/**/*.test.tsx"],
        coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
        extend: { test: { exclude: ["src/slow/**"] } },
      });
      const node = config.test?.projects?.find(
        (entry) => typeof entry === "object" && "test" in entry && entry.test?.name === "node"
      );

      expect(node && typeof node === "object" && "test" in node && node.test?.exclude).toEqual([
        "src/slow/**",
        "src/**/*.test.tsx",
      ]);
    });

    it("runs the domInclude files under jsdom with the setup files", () => {
      const dom = project("dom");

      expect(dom.test?.environment).toBe("jsdom");
      expect(dom.test?.setupFiles).toEqual([WARNING_GUARD_SETUP_FILE, "./src/test/setup.ts"]);
      expect(dom.test?.include).toEqual(["src/**/*.test.tsx", "src/needs-dom.test.ts"]);
    });

    it("runs every other included file under node with no setup files", () => {
      const node = project("node");

      expect(node.test?.environment).toBe("node");
      expect(node.test?.setupFiles).toEqual([WARNING_GUARD_SETUP_FILE]);
      expect(node.test?.include).toEqual(["src/**/*.test.{ts,tsx}"]);
      expect(node.test?.exclude).toEqual(
        expect.arrayContaining(["src/**/*.test.tsx", "src/needs-dom.test.ts"])
      );
    });

    it("gives both projects the shared test options, plugins and aliases", () => {
      for (const name of ["dom", "node"]) {
        const entry = project(name);

        // Extending the root would concatenate its include and setupFiles into the project.
        expect(entry.extends).toBe(false);
        expect(entry.test?.testTimeout).toBe(15000);
        expect(entry.test?.globals).toBe(true);
        expect(entry.plugins?.length).toBeGreaterThan(0);
        expect(entry.resolve?.alias).toEqual({ "@": "/src" });
      }
    });

    it("runs the dom project under domPool, leaving the node project on the default pool", () => {
      const config = defineVitestConfig({
        include: ["src/**/*.test.{ts,tsx}"],
        domInclude: ["src/**/*.test.tsx"],
        domPool: "vmThreads",
        coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
      });
      const projects = config.test?.projects ?? [];
      const byName = (name: string) => {
        const found = projects.find(
          (entry) => typeof entry === "object" && "test" in entry && entry.test?.name === name
        );
        if (!found || typeof found !== "object" || !("test" in found)) {
          throw new Error(`no inline project named ${name}`);
        }
        return found;
      };

      expect(byName("dom").test?.pool).toBe("vmThreads");
      expect(byName("node").test?.pool).toBeUndefined();
    });

    describe("nodeIsolate", () => {
      const withNodeIsolate = (nodeIsolate?: boolean) =>
        defineVitestConfig({
          include: ["src/**/*.test.{ts,tsx}"],
          domInclude: ["src/**/*.test.tsx"],
          ...(nodeIsolate === undefined ? {} : { nodeIsolate }),
          coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
        });
      const named = (config: ReturnType<typeof withNodeIsolate>, name: string) => {
        const found = (config.test?.projects ?? []).find(
          (entry) => typeof entry === "object" && "test" in entry && entry.test?.name === name
        );
        if (!found || typeof found !== "object" || !("test" in found)) {
          throw new Error(`no inline project named ${name}`);
        }
        return found;
      };

      it("drops per-file isolation on the node project only, never on dom", () => {
        const config = withNodeIsolate(false);

        expect(named(config, "node").test?.isolate).toBe(false);
        // The dom project shares jsdom globals and the i18next singleton across files
        // when isolation goes, which breaks it: it must never inherit this.
        expect(named(config, "dom").test?.isolate).toBeUndefined();
      });

      it("leaves isolation at the vitest default when nodeIsolate is omitted", () => {
        const config = withNodeIsolate();

        expect(named(config, "node").test?.isolate).toBeUndefined();
        expect(named(config, "dom").test?.isolate).toBeUndefined();
      });

      it("refuses nodeIsolate without domInclude, rather than silently dropping it", () => {
        expect(() =>
          defineVitestConfig({
            nodeIsolate: false,
            coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
          })
        ).toThrow(/nodeIsolate requires domInclude/);
      });
    });

    describe("domPoolExclude", () => {
      const withExclude = () =>
        defineVitestConfig({
          include: ["src/**/*.test.{ts,tsx}"],
          domInclude: ["src/**/*.test.tsx", "src/needs-dom.test.ts"],
          domPool: "vmThreads",
          domPoolExclude: ["src/unforgeable.test.tsx"],
          coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
          extend: {
            resolve: { alias: { "@": "/src" } },
            test: { testTimeout: 15000, setupFiles: ["./src/test/setup.ts"] },
          },
        });
      const named = (name: string) => {
        const found = (withExclude().test?.projects ?? []).find(
          (entry) => typeof entry === "object" && "test" in entry && entry.test?.name === name
        );
        if (!found || typeof found !== "object" || !("test" in found)) {
          throw new Error(`no inline project named ${name}`);
        }
        return found;
      };

      it("runs the excluded globs in their own dom project on the default pool", () => {
        const fallback = named("dom-default-pool");

        expect(fallback.test?.pool).toBeUndefined();
        expect(fallback.test?.environment).toBe("jsdom");
        expect(fallback.test?.setupFiles).toEqual([
          WARNING_GUARD_SETUP_FILE,
          "./src/test/setup.ts",
        ]);
        expect(fallback.test?.include).toEqual(["src/unforgeable.test.tsx"]);
        expect(fallback.extends).toBe(false);
        expect(fallback.test?.testTimeout).toBe(15000);
      });

      it("keeps them out of the pooled dom project, so no file runs twice", () => {
        const dom = named("dom");

        expect(dom.test?.pool).toBe("vmThreads");
        expect(dom.test?.exclude).toEqual(expect.arrayContaining(["src/unforgeable.test.tsx"]));
      });

      it("still keeps every domInclude glob out of the node project", () => {
        expect(named("node").test?.exclude).toEqual(
          expect.arrayContaining([
            "src/**/*.test.tsx",
            "src/needs-dom.test.ts",
            "src/unforgeable.test.tsx",
          ])
        );
      });

      it("adds no third project when omitted", () => {
        expect((split().test?.projects ?? []).length).toBe(2);
      });

      it("refuses domPoolExclude without domPool, which would be a pointless split", () => {
        expect(() =>
          defineVitestConfig({
            include: ["src/**/*.test.{ts,tsx}"],
            domInclude: ["src/**/*.test.tsx"],
            domPoolExclude: ["src/unforgeable.test.tsx"],
            coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
          })
        ).toThrow(/domPoolExclude requires domPool/);
      });
    });

    it("refuses domPool without domInclude, rather than silently dropping it", () => {
      expect(() =>
        defineVitestConfig({
          domPool: "vmThreads",
          coverage: { include: ["src/**/*.tsx"], exclude: [], thresholds: { lines: 70 } },
        })
      ).toThrow(/domPool requires domInclude/);
    });

    it("leaves both pools unset when domPool is omitted", () => {
      expect(project("dom").test?.pool).toBeUndefined();
      expect(project("node").test?.pool).toBeUndefined();
    });

    it("keeps coverage and reporters at the root, where vitest reads them", () => {
      const config = split();

      expect(config.test?.coverage?.thresholds).toEqual({ lines: 70 });
      expect(config.test?.reporters).toEqual(["default", "junit"]);
      expect(config.test?.outputFile).toEqual({ junit: "test-results/junit.xml" });
    });
  });
});
