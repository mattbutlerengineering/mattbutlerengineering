import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { buildVitestPreset } from "#vitest-base";

/**
 * Patterns indicating a test file needs per-file Vitest worker isolation
 * (`isolate: true`) or a Fastify/global setup file:
 * - module/env/global/timer/spy mocking (`vi.mock`, `vi.spyOn`, etc.)
 * - Fastify app boots or TCP listeners (`buildApp`, `Fastify(`, `.listen(`)
 * - environment or global mutations (`process.env`, `globalThis.`, `global.`)
 */
const REQUIRES_ISOLATION =
  /\bvi\.(mock|doMock|resetModules|stubEnv|stubGlobal|useFakeTimers|spyOn)\b|\b(buildApp|Fastify\(|app\.listen|\.listen\()|\bprocess\.env\b|\bglobalThis\.|\bglobal\./;

/**
 * Returns true when a test file's source requires per-file worker isolation.
 *
 * @param {string} fileName
 * @param {string} source
 * @returns {boolean}
 */
export function requiresTestIsolation(fileName, source) {
  if (fileName.endsWith(".integration.test.ts")) return true;
  return REQUIRES_ISOLATION.test(source);
}

/**
 * Walks `roots` (relative to `rootDir`) and partitions test files matching
 * `extensions` into `shared` (`isolate: false`, no setup file) and `isolated`
 * (`isolate: true`). Defaults to `*.test.ts` for the TypeScript packages that
 * first used this; a plain-JS package (no build step, like `infrastructure/worker`)
 * passes `[".test.js"]`.
 *
 * @param {string} rootDir
 * @param {readonly string[]} roots
 * @param {readonly string[]} [extensions]
 * @returns {{ shared: string[]; isolated: string[] }}
 */
export function partitionPureVitestFiles(rootDir, roots, extensions = [".test.ts"]) {
  /** @type {string[]} */
  const shared = [];
  /** @type {string[]} */
  const isolated = [];

  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === "dist") continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (extensions.some((ext) => entry.endsWith(ext))) {
        const rel = relative(rootDir, full).split(sep).join("/");
        const src = readFileSync(full, "utf8");
        if (requiresTestIsolation(entry, src)) isolated.push(rel);
        else shared.push(rel);
      }
    }
  };

  for (const root of roots) {
    walk(join(rootDir, root));
  }

  return { shared, isolated };
}

/**
 * Node-environment vitest preset. Environment defaults to "node".
 *
 * @param {import("#vitest-base").VitestPresetOptions} options
 * @returns {import("vitest/config").ViteUserConfig}
 */
export function defineVitestConfig(options) {
  return buildVitestPreset(options);
}
