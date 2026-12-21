#!/usr/bin/env node
/**
 * Runs multiple `tsc --noEmit -p <project>` invocations in parallel for a
 * package with disjoint tsconfigs (e.g. `tsconfig.test.json` +
 * `tsconfig.e2e.json`), buffering per-project output so diagnostics never
 * interleave and failing closed if any project fails or none are supplied.
 */
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Resolve `typescript/bin/tsc` from `cwd`'s package first, falling back to
 * `scripts/` (same lookup order as `typecheck-covers-tests.test.mjs`).
 *
 * @param {string} cwd
 * @returns {string}
 */
export function resolveTscBin(cwd) {
  const scriptsDir = resolve(fileURLToPath(import.meta.url), "..");
  let lastError;
  for (const dir of [cwd, scriptsDir]) {
    try {
      return createRequire(join(dir, "package.json")).resolve("typescript/bin/tsc");
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Could not resolve typescript/bin/tsc from ${cwd}`, { cause: lastError });
}

/**
 * Run one `tsc --noEmit -p <project>` process and buffer its output.
 *
 * @param {string} tscBin
 * @param {string} project
 * @param {string} cwd
 * @returns {Promise<{ project: string, status: number, stdout: string, stderr: string }>}
 */
function runOne(tscBin, project, cwd) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [tscBin, "--noEmit", "-p", project], {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      done({ project, status: 1, stdout, stderr: `${stderr}${error.message}\n` });
    });
    child.on("close", (code) => {
      done({ project, status: code ?? 1, stdout, stderr });
    });
  });
}

/**
 * Type-check every tsconfig in `projects` concurrently.
 *
 * @param {readonly string[]} projects
 * @param {{
 *   cwd?: string,
 *   tscBin?: string,
 *   writeStdout?: (text: string) => void,
 *   writeStderr?: (text: string) => void,
 * }} [options]
 * @returns {Promise<number>} 0 if every project succeeded, 1 otherwise
 */
export async function runTypecheckProjects(projects, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const writeStdout = options.writeStdout ?? ((text) => process.stdout.write(text));
  const writeStderr = options.writeStderr ?? ((text) => process.stderr.write(text));

  if (!Array.isArray(projects) || projects.length === 0) {
    writeStderr("Usage: node scripts/run-typecheck.mjs <tsconfig> [<tsconfig> ...]\n");
    return 1;
  }

  const tscBin = options.tscBin ?? resolveTscBin(cwd);
  const results = await Promise.all(projects.map((project) => runOne(tscBin, project, cwd)));

  let failed = false;
  for (const result of results) {
    if (result.stdout) writeStdout(result.stdout);
    if (result.stderr) writeStderr(result.stderr);
    if (result.status !== 0) failed = true;
  }
  return failed ? 1 : 0;
}

if (
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exit(await runTypecheckProjects(process.argv.slice(2)));
}
