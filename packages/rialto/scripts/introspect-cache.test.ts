// @vitest-environment node
import { describe, it, expect, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  introspectComponents,
  RIALTO_INTROSPECT_CACHE_ENV,
  type ComponentMetadata,
} from "./component-metadata.js";
import { shouldPrewarmIntrospectCache } from "../vitest.global-setup.js";

const RIALTO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/tagged-components"
);

describe("introspectComponents run-scoped cache", () => {
  const originalCacheEnv = process.env[RIALTO_INTROSPECT_CACHE_ENV];
  const tmpFiles: string[] = [];

  afterEach(() => {
    if (originalCacheEnv === undefined) delete process.env[RIALTO_INTROSPECT_CACHE_ENV];
    else process.env[RIALTO_INTROSPECT_CACHE_ENV] = originalCacheEnv;
    for (const file of tmpFiles.splice(0)) fs.rmSync(file, { force: true });
  });

  it("reads the run-scoped JSON snapshot when invoked for RIALTO_ROOT", () => {
    const sentinel: ComponentMetadata[] = [
      {
        name: "SentinelWidget",
        exportIdentifier: "SentinelWidget",
        importPath: "@mattbutlerengineering/rialto",
        subpath: "SentinelWidget",
        props: [],
        slots: [],
        characterLimits: [],
      },
    ];
    const tmpFile = path.join(os.tmpdir(), `rialto-cache-test-${process.pid}-${Date.now()}.json`);
    tmpFiles.push(tmpFile);
    fs.writeFileSync(tmpFile, JSON.stringify(sentinel), "utf-8");
    process.env[RIALTO_INTROSPECT_CACHE_ENV] = tmpFile;

    expect(introspectComponents(RIALTO_ROOT)).toEqual(sentinel);
  });

  it("ignores the cache when invoked for a non-Rialto fixture directory", () => {
    const tmpFile = path.join(os.tmpdir(), `rialto-cache-ignore-${process.pid}-${Date.now()}.json`);
    tmpFiles.push(tmpFile);
    fs.writeFileSync(tmpFile, JSON.stringify([]), "utf-8");
    process.env[RIALTO_INTROSPECT_CACHE_ENV] = tmpFile;

    // Fixture root must still parse its own components, never return Rialto's cache.
    const fixtureComponents = introspectComponents(FIXTURE_ROOT);
    expect(fixtureComponents.length).toBeGreaterThan(0);
  });

  it("falls back cleanly if the cache env var points to a nonexistent file", () => {
    process.env[RIALTO_INTROSPECT_CACHE_ENV] = path.join(
      os.tmpdir(),
      `rialto-cache-missing-${process.pid}-${Date.now()}.json`
    );

    const fixtureComponents = introspectComponents(FIXTURE_ROOT);
    expect(fixtureComponents.length).toBeGreaterThan(0);
  });
});

describe("shouldPrewarmIntrospectCache", () => {
  it("pre-warms on unfiltered suite runs and script-targeted runs", () => {
    expect(shouldPrewarmIntrospectCache(["node", "/bin/vitest", "run"])).toBe(true);
    expect(shouldPrewarmIntrospectCache(["node", "/bin/vitest", "run", "--coverage"])).toBe(true);
    expect(
      shouldPrewarmIntrospectCache([
        "node",
        "/bin/vitest",
        "run",
        "scripts/generate-exports.test.ts",
      ])
    ).toBe(true);
    expect(shouldPrewarmIntrospectCache(["node", "/bin/vitest", "run", "--project", "node"])).toBe(
      true
    );
  });

  it("skips pre-warming on targeted non-script DOM test runs", () => {
    expect(
      shouldPrewarmIntrospectCache([
        "node",
        "/bin/vitest",
        "run",
        "src/components/Button/Button.test.tsx",
      ])
    ).toBe(false);
    expect(shouldPrewarmIntrospectCache(["node", "/bin/vitest", "run", "--project", "dom"])).toBe(
      false
    );
  });
});
