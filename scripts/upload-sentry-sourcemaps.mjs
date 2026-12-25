#!/usr/bin/env node

/**
 * upload-sentry-sourcemaps.mjs — upload already-debug-ID-stamped source maps
 * from a built Vite `dist/` directory and delete `**\/*.map` afterwards.
 *
 * Decoupled from `vite build` per ADR-077 so Turbo's `build` task produces a
 * byte-identical `dist/` regardless of whether `SENTRY_AUTH_TOKEN` is set.
 * The app's Vite config still runs `sentryVitePlugin` with
 * `{ sourcemaps: { upload: false, delete: false } }` so debug IDs are stamped
 * into both JS chunks and `.map` files before SRI hashes are computed.
 *
 * Uses the `sentry` SDK already installed transitively through the app's
 * `@sentry/vite-plugin` -> `@sentry/bundler-plugins` -> `sentry` chain — no
 * extra workspace dependency is added.
 *
 * Fails closed on:
 *   - missing SENTRY_AUTH_TOKEN / SENTRY_ORG / SENTRY_PROJECT (never echoes values)
 *   - missing distDir or zero `.map` files
 *   - upload error or zero uploaded files (leaves `.map` files intact on failure)
 *
 * Usage:
 *   node scripts/upload-sentry-sourcemaps.mjs <distDir>
 */

import { readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REQUIRED_ENV = ["SENTRY_AUTH_TOKEN", "SENTRY_ORG", "SENTRY_PROJECT"];

/**
 * Find every `*.map` file under `distDir` (absolute paths).
 * Throws if `distDir` does not exist.
 *
 * @param {string} distDir
 * @returns {string[]}
 */
export function findSourceMaps(distDir) {
  return readdirSync(distDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".map"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/**
 * Resolve `createSentrySDK` from the app owning `distDir` (via its
 * `@sentry/vite-plugin` -> `@sentry/bundler-plugins` -> `sentry` chain).
 *
 * @param {string} distDir
 * @returns {Promise<(opts: { token: string, org: string, project: string }) => { sourcemap: { upload: (params: { directory: string, allowEmpty: boolean, noRewrite: boolean }) => Promise<{ filesUploaded?: number } | undefined> } }>}
 */
async function loadCreateSentrySDK(distDir) {
  const appDir = dirname(resolve(distDir));
  const appRequire = createRequire(join(appDir, "package.json"));
  const vitePluginPkg = appRequire.resolve("@sentry/vite-plugin/package.json");
  const vitePluginRequire = createRequire(vitePluginPkg);
  const bundlerPluginsPkg = vitePluginRequire.resolve("@sentry/bundler-plugins/package.json");
  const bundlerPluginsRequire = createRequire(bundlerPluginsPkg);
  const sentryEntry = bundlerPluginsRequire.resolve("sentry");
  const mod = await import(pathToFileURL(sentryEntry).href);
  if (typeof mod.createSentrySDK !== "function") {
    throw new Error("Resolved sentry package does not export createSentrySDK");
  }
  return mod.createSentrySDK;
}

/**
 * Upload source maps from `distDir` to Sentry and remove `**\/*.map` only after
 * the upload succeeds.
 *
 * @param {string} distDir
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ createSentrySDK?: Awaited<ReturnType<typeof loadCreateSentrySDK>>, findMaps?: typeof findSourceMaps, removeFile?: (path: string) => void }} [deps]
 * @returns {Promise<{ uploaded: number, deleted: number }>}
 */
export async function uploadAndDeleteSourcemaps(distDir, env = process.env, deps = {}) {
  const missing = REQUIRED_ENV.filter((key) => !env[key] || env[key].trim() === "");
  if (missing.length > 0) {
    throw new Error(`Missing required Sentry upload env var(s): ${missing.join(", ")}`);
  }

  const findMaps = deps.findMaps ?? findSourceMaps;
  const removeFile = deps.removeFile ?? ((filePath) => rmSync(filePath, { force: true }));
  const maps = findMaps(distDir);
  if (maps.length === 0) {
    throw new Error(`No source map (*.map) files found in ${distDir}`);
  }

  const createSentrySDK = deps.createSentrySDK ?? (await loadCreateSentrySDK(distDir));
  const sdk = createSentrySDK({
    token: env.SENTRY_AUTH_TOKEN,
    org: env.SENTRY_ORG,
    project: env.SENTRY_PROJECT,
  });

  // `noRewrite: true` preserves the exact JS bytes Vite wrote so SRI hashes stay valid.
  const result = await sdk.sourcemap.upload({
    directory: resolve(distDir),
    allowEmpty: false,
    noRewrite: true,
  });

  if (result?.filesUploaded === 0) {
    throw new Error(`Sentry reported 0 source map files uploaded from ${distDir}`);
  }

  for (const mapPath of maps) {
    removeFile(mapPath);
  }

  return { uploaded: result?.filesUploaded ?? maps.length, deleted: maps.length };
}

/* c8 ignore start -- CLI entrypoint, exercised by deploy-static.yml; uploadAndDeleteSourcemaps is unit-tested */
async function main() {
  const distDir = process.argv[2];
  if (!distDir) {
    console.error("Usage: upload-sentry-sourcemaps.mjs <distDir>");
    process.exit(1);
  }

  try {
    const { uploaded, deleted } = await uploadAndDeleteSourcemaps(distDir);
    console.log(
      `${distDir}: uploaded ${uploaded} source map artifact(s) to Sentry and deleted ${deleted} local .map file(s).`
    );
  } catch (err) {
    console.error(`::error::${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
/* c8 ignore stop */
