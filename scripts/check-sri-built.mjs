#!/usr/bin/env node
/**
 * Build-output check for Subresource Integrity (#12143, follow-up to #12105).
 *
 * After `pnpm build`, every eligible same-origin script, stylesheet and
 * modulepreload in each app's emitted HTML must carry an `integrity` that
 * matches the file on disk. Catches `sriPlugin()` removed from a vite config
 * and a later plugin rewriting bytes after hashing. Dynamic chunks and sw.js
 * are a documented gap (see vite-plugin-sri.mjs).
 *
 * Runs in `pnpm repo-audit`, which the CI Build job runs after `pnpm build`.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { TAG_RE, attr, eligible, hashOf, htmlFiles } from "./vite-plugin-sri.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Apps whose vite.config uses `sriPlugin()`, with their vite `base`. */
export const SRI_APPS = [
  { app: "hospitality", base: "/hospitality/" },
  { app: "marketing", base: "/" },
  { app: "rialto-web", base: "/rialto/" },
  { app: "gen", base: "/gen/" },
];

/** Problems (strings) for one HTML document; `lookup(name)` returns file bytes or undefined. */
export function findSriProblems(html, lookup, base = "/") {
  const problems = [];
  for (const [, tag, attrs] of html.matchAll(TAG_RE)) {
    const t = tag.toLowerCase();
    if (!eligible(t, attrs)) continue;
    const url = attr(attrs, t === "script" ? "src" : "href");
    if (url === undefined || !url.startsWith(base)) continue;
    const name = url.slice(base.length).split(/[?#]/)[0];
    const data = lookup(name);
    if (data === undefined) continue;
    const integrity = attr(attrs, "integrity");
    if (integrity === undefined) problems.push(`missing integrity: ${name}`);
    else if (!integrity.split(/\s+/).includes(hashOf(data))) problems.push(`wrong hash: ${name}`);
  }
  return problems;
}

export function checkBuiltApp(distDir, base) {
  const lookup = (name) => {
    const file = join(distDir, name);
    return existsSync(file) ? readFileSync(file) : undefined;
  };
  return htmlFiles(distDir).flatMap((file) =>
    findSriProblems(readFileSync(file, "utf8"), lookup, base).map(
      (p) => `${file.slice(distDir.length + 1)}: ${p}`
    )
  );
}

function main() {
  const failures = [];
  for (const { app, base } of SRI_APPS) {
    const dist = join(root, "apps", app, "dist");
    if (!existsSync(dist)) {
      // Locally an unbuilt app is not a finding; in CI the build always ran.
      if (process.env.CI) failures.push(`${app}: dist missing after build`);
      else process.stdout.write(`check-sri-built: ${app} not built, skipped\n`);
      continue;
    }
    for (const p of checkBuiltApp(dist, base)) failures.push(`${app}: ${p}`);
  }
  if (failures.length) {
    console.error(`check-sri-built: ${failures.length} problem(s)\n${failures.join("\n")}`);
    process.exit(1);
  }
  process.stdout.write("check-sri-built: ok\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
