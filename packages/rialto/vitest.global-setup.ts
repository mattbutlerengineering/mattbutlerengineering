import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { introspectComponents, RIALTO_INTROSPECT_CACHE_ENV } from "./scripts/component-metadata.js";

const RIALTO_ROOT = path.dirname(fileURLToPath(import.meta.url));

/**
 * Decide whether this Vitest invocation may execute any of the `scripts/*.test.ts`
 * suites that call `introspectComponents(RIALTO_ROOT)`.
 *
 * Full suite runs (no positional file filters) and any filter targeting `scripts/`
 * pre-warm the cache once in Vitest's un-instrumented main process; single-file
 * component DOM TDD runs (`vitest run src/components/Button/Button.test.tsx`)
 * skip pre-warming so they pay 0 ms.
 */
export function shouldPrewarmIntrospectCache(argv: readonly string[]): boolean {
  const vitestIdx = argv.findIndex(
    (arg) => arg.endsWith("/vitest") || arg.endsWith("/vitest.mjs") || arg === "vitest"
  );
  const tail = vitestIdx >= 0 ? argv.slice(vitestIdx + 1) : argv.slice(2);
  const filters: string[] = [];
  for (let i = 0; i < tail.length; i += 1) {
    const arg = tail[i];
    if (!arg || arg === "run" || arg === "watch" || arg === "bench") continue;
    if (arg.startsWith("-")) {
      // Skip value for two-token flags like `--project dom` or `--config foo`.
      if (!arg.includes("=") && i + 1 < tail.length && !tail[i + 1]?.startsWith("-")) {
        const next = tail[i + 1];
        if (
          arg === "-c" ||
          arg === "--config" ||
          arg === "--project" ||
          arg === "-t" ||
          arg === "--testNamePattern" ||
          arg === "--reporter" ||
          arg === "--outputFile" ||
          arg === "--shard" ||
          arg === "--maxWorkers" ||
          arg === "--pool"
        ) {
          i += 1;
          // If the user explicitly scoped to a non-node project, no scripts test runs.
          if (arg === "--project" && next !== "node") return false;
        }
      }
      continue;
    }
    filters.push(arg);
  }
  if (filters.length === 0) return true;
  return filters.some(
    (f) =>
      f.includes("scripts") ||
      f.includes("drift") ||
      f.includes("metadata") ||
      f.includes("generate-") ||
      f.includes("introspect")
  );
}

/**
 * Vitest globalSetup: parse Rialto's component tree ONCE in the un-instrumented
 * main process and expose the JSON snapshot to all worker processes (and
 * `generate-catalog.ts` subprocesses) for the duration of this run.
 *
 * Without this, 6 `scripts/*.test.ts` files (plus `generate-catalog.ts`) each
 * run a full TypeScript Compiler API program + typecheck — 6 of them inside
 * V8-instrumented coverage workers (~25-30s each in CI = ~172s of CPU time).
 */
export function setup(): (() => void) | undefined {
  if (!shouldPrewarmIntrospectCache(process.argv)) return undefined;

  // Idempotent when Vitest invokes globalSetup across multiple projects.
  const existing = process.env[RIALTO_INTROSPECT_CACHE_ENV];
  if (existing && fs.existsSync(existing)) return undefined;

  delete process.env[RIALTO_INTROSPECT_CACHE_ENV];
  const components = introspectComponents(RIALTO_ROOT);
  const cacheFile = path.join(os.tmpdir(), `rialto-introspect-${process.pid}-${Date.now()}.json`);
  const tmpFile = `${cacheFile}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(components), "utf-8");
  fs.renameSync(tmpFile, cacheFile);
  process.env[RIALTO_INTROSPECT_CACHE_ENV] = cacheFile;

  return () => {
    delete process.env[RIALTO_INTROSPECT_CACHE_ENV];
    fs.rmSync(cacheFile, { force: true });
  };
}
