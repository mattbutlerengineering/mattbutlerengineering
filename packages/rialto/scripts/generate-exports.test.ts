// @vitest-environment node
/**
 * TDD: generate-exports.ts must consume the canonical introspectComponents()
 * model from component-metadata.ts rather than scanning the filesystem
 * directly via lib-entrypoints.ts.  The exports map it produces must remain
 * byte-identical to the committed package.json "exports" field, including
 * the ./Toast subpath.
 */
import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as os from "node:os";
import { buildExportsMap, writeStylesTypeStub } from "./generate-exports.js";
import { libEntries } from "./lib-entrypoints.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RIALTO_ROOT = path.resolve(__dirname, "..");

describe("buildExportsMap", () => {
  // `buildExportsMap()` runs `introspectComponents()`, a full TS Compiler API
  // program + typecheck. It is deterministic for a fixed tree and nothing here
  // mutates that tree, so the suite builds the map once and asserts on it.
  // Frozen, so a future test cannot mutate the shared map out from under the
  // others; the `calls ... once` test below pins the single call site.
  let map: ReturnType<typeof buildExportsMap>;

  beforeAll(() => {
    map = Object.freeze(buildExportsMap(RIALTO_ROOT));
  });

  it("includes ./Toast subpath (Toast dir exports ToastProvider, not Toast)", () => {
    expect(Object.keys(map)).toContain("./Toast");
  });

  it("includes the root, motion, hooks, providers, styles, and manifest entries", () => {
    expect(Object.keys(map)).toContain(".");
    expect(Object.keys(map)).toContain("./motion");
    expect(Object.keys(map)).toContain("./hooks");
    expect(Object.keys(map)).toContain("./providers");
    expect(Object.keys(map)).toContain("./styles");
    expect(Object.keys(map)).toContain("./manifest");
  });

  it("exposes one ./locales/<tag> subpath per non-default locale (ADR-028)", () => {
    for (const tag of ["en-GB", "es-MX", "fr-CA"]) {
      expect(map[`./locales/${tag}`]).toEqual({
        "mbe-source": `./src/i18n/locales/${tag}.ts`,
        types: `./dist/lib/i18n/locales/${tag}.d.ts`,
        import: `./dist/lib/i18n/locales/${tag}.js`,
      });
    }
    expect(Object.keys(map)).not.toContain("./locales/en-US");
  });

  it("leads every export entry with an mbe-source target pointing outside dist/", () => {
    for (const [subpath, entry] of Object.entries(map)) {
      expect(typeof entry, `${subpath} should be a conditional export object`).toBe("object");
      const keys = Object.keys(entry as Record<string, string>);
      expect(keys[0], `${subpath} must list mbe-source first`).toBe("mbe-source");
      const sourceTarget = (entry as Record<string, string>)["mbe-source"];
      expect(sourceTarget, `${subpath} mbe-source must be defined`).toBeDefined();
      expect(sourceTarget, `${subpath} mbe-source must not point under dist/`).not.toMatch(
        /(^|\/)dist(\/|$)/
      );
      expect(
        fs.existsSync(path.join(RIALTO_ROOT, sourceTarget ?? "")),
        `${subpath} mbe-source target ${sourceTarget} does not exist`
      ).toBe(true);
    }
  });

  it("emits declarations for every library entry and everything providers re-export", () => {
    // An entry whose source sits outside tsconfig.lib.json's `include` builds
    // JS but no .d.ts, so its exports-map `types` path points at nothing and
    // consumers get a type error that source-level typecheck never sees.
    const tsconfig = JSON.parse(
      fs.readFileSync(path.join(RIALTO_ROOT, "tsconfig.lib.json"), "utf8")
    ) as { include: string[] };
    const included = tsconfig.include.map((p) => path.join(RIALTO_ROOT, p));
    const sources = [
      ...libEntries.map((e) => e.source),
      path.join(RIALTO_ROOT, "src/i18n/RialtoLocaleProvider.tsx"),
    ];
    for (const source of sources) {
      const covered = included.some((inc) => source === inc || source.startsWith(inc + path.sep));
      expect(
        covered,
        `${path.relative(RIALTO_ROOT, source)} not in tsconfig.lib.json include`
      ).toBe(true);
    }
  });

  it("produces an exports map byte-identical to the committed package.json exports", () => {
    const serialized = JSON.stringify(map, null, 2);

    const pkg = JSON.parse(fs.readFileSync(path.join(RIALTO_ROOT, "package.json"), "utf-8")) as {
      exports: unknown;
    };

    const committed = JSON.stringify(pkg.exports, null, 2);
    expect(serialized).toBe(committed);
  });

  // One `buildExportsMap()` call per suite, not per test: each one runs
  // `introspectComponents()`, a full TS Compiler API program + typecheck, and v8
  // coverage multiplies that ~8x (measured in CI: 18.6s per call, so this file
  // was 74.3s of rialto's 377s `test:coverage` task). The four sibling
  // build-script suites already call it once in a `beforeAll`; this one did not.
  // The regex is escaped, so it does not count itself.
  it("calls buildExportsMap once for the whole suite, not once per test", () => {
    const source = fs.readFileSync(__filename, "utf-8");
    expect(source.match(/buildExportsMap\(RIALTO_ROOT\)/g)).toHaveLength(1);
  });
});

describe("writeStylesTypeStub", () => {
  // The ./styles subpath's `types` points at dist/lib/styles.d.ts, which vite
  // does not emit (there is no styles.ts source). The build must write this
  // stub or consumers fail to typecheck the side-effect CSS import (TS2882).
  it("writes a side-effect-only declaration stub into dist/lib", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rialto-stub-"));
    try {
      fs.mkdirSync(path.join(tmpRoot, "dist", "lib"), { recursive: true });
      writeStylesTypeStub(tmpRoot);
      const stub = fs.readFileSync(path.join(tmpRoot, "dist", "lib", "styles.d.ts"), "utf-8");
      expect(stub).toContain("export {};");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
