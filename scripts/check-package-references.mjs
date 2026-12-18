#!/usr/bin/env node
/**
 * Package-reference rot check (#12680, "skill rotsquatting").
 *
 * An instruction file that installs a package nobody owns hands the install to
 * whoever registers the name first. This pulls npm package names out of
 * install commands (`npx`, `pnpm dlx`, `npm install`) in the files an agent
 * follows, and asks the npm registry whether each one exists.
 *
 * Covers npm only. Repositories and hosts are covered by check-skill-sources.mjs.
 * A registry that cannot be reached is reported, not failed, so an outage does
 * not turn the nightly red.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isInstructionSurface } from "./check-skill-sources.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY = "https://registry.npmjs.org";

const INSTALL_COMMAND =
  /\b(?:npx|pnpm\s+dlx|npm\s+(?:i|install)|pnpm\s+(?:add|install))\b([^\n`;&|)]*)/g;
const PACKAGE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
/** A trailing `@version` or `@tag`; the leading `@` of a scope is kept. */
const VERSION_SUFFIX = /(?<=.)@[^/]*$/;

function packageOf(arg) {
  const name = arg.replace(/^["']|["']$/g, "").replace(VERSION_SUFFIX, "");
  return PACKAGE_NAME.test(name) ? name : undefined;
}

/** @returns {string[]} distinct npm package names, in first-seen order. */
export function extractNpmPackages(text) {
  const joined = text.replace(/\\\r?\n\s*/g, " ");
  const names = [...joined.matchAll(INSTALL_COMMAND)]
    .map(([, rest]) =>
      rest
        .trim()
        .split(/\s+/)
        .find((arg) => arg && !arg.startsWith("-"))
    )
    .map((arg) => (arg ? packageOf(arg) : undefined))
    .filter(Boolean);
  return [...new Set(names)];
}

/** @param {(name: string) => Promise<number>} lookup HTTP status for a package. */
export async function findMissingPackages(names, lookup) {
  const results = await Promise.all(names.map(async (name) => [name, await lookup(name)]));
  return {
    missing: results.filter(([, status]) => status === 404).map(([name]) => name),
    unknown: results.filter(([, status]) => status !== 200 && status !== 404).map(([name]) => name),
  };
}

async function registryStatus(name) {
  try {
    const response = await fetch(`${REGISTRY}/${name.replace("/", "%2F")}`, {
      method: "HEAD",
      signal: AbortSignal.timeout(15_000),
    });
    return response.status;
  } catch {
    return 0;
  }
}

async function main() {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: REPO_ROOT, encoding: "utf-8" })
    .split("\0")
    .filter(isInstructionSurface);
  const names = [
    ...new Set(
      files.flatMap((path) => extractNpmPackages(readFileSync(resolve(REPO_ROOT, path), "utf-8")))
    ),
  ];
  // An empty list means the check looked at nothing, not that all is well.
  if (files.length === 0 || names.length === 0) {
    console.error(`Package-reference check found nothing to check (${files.length} files).`);
    process.exit(1);
  }
  const { missing, unknown } = await findMissingPackages(names, registryStatus);
  if (unknown.length > 0) console.warn(`Registry unreachable for: ${unknown.join(", ")}`);
  if (missing.length > 0) {
    console.error(
      `Package-reference check failed. Not on npm: ${missing.join(", ")}.\n` +
        "Do not install a name nobody owns; fix or remove the reference."
    );
    process.exit(1);
  }
  process.stdout.write(
    `Package references OK (${names.length} packages, ${files.length} files).\n`
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
