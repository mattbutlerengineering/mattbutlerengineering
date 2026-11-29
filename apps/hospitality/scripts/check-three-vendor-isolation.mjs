#!/usr/bin/env node
// Guards the #10475 split: three.js (`three-vendor-*.js`) is only for the lazy
// availability Passage scene, so it must stay off the initial bundle. Reads the
// BUILT output:
//   1. dist/index.html must not modulepreload or script-load three-vendor;
//   2. only passage-scene-*.js may statically import three-vendor (dynamic
//      `import()` is the lazy route and is fine).

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST_DIR = path.join(APP_DIR, "dist");
const ASSETS_DIR = path.join(DIST_DIR, "assets");

const THREE_VENDOR = /^three-vendor-.*\.js$/;
const PASSAGE_SCENE = /^passage-scene-.*\.js$/;

const STATIC_IMPORT =
  /\b(?:import|export)\s*(?:[^"';()]*?\bfrom\s*)?["']\.\/three-vendor-[^"']*\.js["']/;

const HTML_EAGER_REFERENCE =
  /<(?:link|script)\b[^>]*(?:href|src)=["'][^"']*three-vendor-[^"']*\.js["'][^>]*>/i;

/** Pure decision: one line per leak; empty means three-vendor is isolated. */
export function findThreeVendorLeaks({ indexHtml, chunks }) {
  const leaks = [];

  if (HTML_EAGER_REFERENCE.test(indexHtml)) {
    leaks.push("index.html loads three-vendor eagerly (modulepreload or script tag)");
  }

  for (const [file, source] of Object.entries(chunks)) {
    if (THREE_VENDOR.test(file) || PASSAGE_SCENE.test(file)) continue;
    if (STATIC_IMPORT.test(source)) {
      leaks.push(`${file} statically imports three-vendor (only passage-scene-*.js may)`);
    }
  }

  return leaks;
}

function main() {
  let indexHtml;
  let files;
  try {
    indexHtml = readFileSync(path.join(DIST_DIR, "index.html"), "utf8");
    files = readdirSync(ASSETS_DIR).filter((file) => file.endsWith(".js"));
  } catch {
    console.error(`dist not found at ${DIST_DIR} — run "pnpm build" before size:check.`);
    process.exit(1);
  }

  // Until a page imports the Passage (#10474), the bundler drops the unreachable
  // scene and there is no three-vendor chunk to guard. That is not a leak.
  if (!files.some((file) => THREE_VENDOR.test(file))) {
    process.stdout.write(
      "No three-vendor chunk built (scene not yet reachable); nothing to guard.\n"
    );
    return;
  }

  const chunks = Object.fromEntries(
    files.map((file) => [file, readFileSync(path.join(ASSETS_DIR, file), "utf8")])
  );
  const leaks = findThreeVendorLeaks({ indexHtml, chunks });
  if (leaks.length > 0) {
    console.error(
      `three-vendor (three.js) leaked onto the initial bundle:\n${leaks.map((l) => `  - ${l}`).join("\n")}`
    );
    process.exit(1);
  }

  process.stdout.write("three-vendor stays off the initial bundle.\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
