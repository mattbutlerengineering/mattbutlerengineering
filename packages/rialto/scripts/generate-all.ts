#!/usr/bin/env npx tsx
/**
 * Single-parse artifact orchestrator for packages/rialto.
 *
 * Calls introspectComponents() ONCE and passes the result to every generator
 * that consumes the canonical ComponentMetadata model, then updates the
 * exports map. Replaces three separate script invocations (build:registry,
 * manifest, exports) with one unified build step:
 *
 *   pnpm build  →  vite build && tsx scripts/generate-all.ts
 *
 * Artifacts written:
 *   registry.json           ← buildRegistry(components, version)
 *   dist/manifest.json      ← buildManifest(components, version, DETERMINISTIC_TIMESTAMP)
 *   dist/lib/styles.d.ts    ← writeStylesTypeStub(rootDir)
 *
 * Does NOT mutate package.json during build (keeps builds pure/cacheable);
 * checks exports sync and prints a command hint when out of sync.
 *
 * Usage: npx tsx scripts/generate-all.ts
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { introspectComponents } from "./component-metadata.js";
import { buildRegistry } from "./generate-registry.js";
import { buildManifest } from "./generate-manifest.js";
import { buildExportsMap, writeStylesTypeStub } from "./generate-exports.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

/** Fixed timestamp so consecutive builds emit byte-identical dist/manifest.json (ADR-077). */
const DETERMINISTIC_GENERATED_AT = "1970-01-01T00:00:00.000Z";

function writeIfChanged(filePath: string, content: string): boolean {
  if (fs.existsSync(filePath) && fs.readFileSync(filePath, "utf-8") === content) {
    return false;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return true;
}

function main(): void {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf-8")) as {
    version: string;
    exports?: unknown;
  };

  // Single parse — shared by every generator that needs component metadata.
  const components = introspectComponents(rootDir);

  // ── registry.json ──────────────────────────────────────────────────────────
  const registry = buildRegistry(components, pkg.version);
  const registryPath = path.join(rootDir, "registry.json");
  const registryChanged = writeIfChanged(registryPath, JSON.stringify(registry, null, 2) + "\n");
  console.log(
    registryChanged
      ? `Generated registry: ${components.length} components → ${registryPath}`
      : `Registry already up to date: ${registryPath}`
  );

  // ── dist/manifest.json ─────────────────────────────────────────────────────
  const manifestPath = path.join(rootDir, "dist/manifest.json");
  const manifest = buildManifest(components, pkg.version, DETERMINISTIC_GENERATED_AT);
  const manifestChanged = writeIfChanged(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log(
    manifestChanged
      ? `Generated manifest: ${components.length} components → ${manifestPath}`
      : `Manifest already up to date: ${manifestPath}`
  );

  // ── package.json exports (check only; never mutate package.json in build) ─
  // The ./styles subpath points at a dist/lib/styles.d.ts stub that vite does
  // not emit (no styles.ts source) — write it here so consumers' typecheck can
  // resolve the side-effect CSS import. (Previously done by `pnpm exports`.)
  writeStylesTypeStub(rootDir);
  const exportsMap = buildExportsMap(rootDir, components);
  const currentExports = JSON.stringify(pkg.exports, null, 2);
  const desiredExports = JSON.stringify(exportsMap, null, 2);

  if (currentExports !== desiredExports) {
    console.warn(
      `[generate-all] package.json exports map is out of sync (${Object.keys(exportsMap).length} entries). ` +
        "Run `pnpm --filter @mattbutlerengineering/rialto exports` to update package.json."
    );
  } else {
    console.log("[generate-all] exports map already in sync.");
  }
}

main();
