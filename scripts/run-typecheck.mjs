#!/usr/bin/env node
/**
 * Runs multiple `tsc --noEmit -p <project>` (or opt-in `tsgo --noEmit -p
 * <project>` when `MBE_TYPECHECK_ENGINE=tsgo`) invocations in parallel for a
 * package with disjoint tsconfigs (e.g. `tsconfig.test.json` +
 * `tsconfig.e2e.json`), buffering per-project output so diagnostics never
 * interleave and failing closed if any project fails, none are supplied, or an
 * unknown engine is requested.
 */
import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = resolve(fileURLToPath(import.meta.url), "..");

/**
 * Determine which typecheck engine to run from `MBE_TYPECHECK_ENGINE`.
 * Defaults to `"tsc"` so CI remains authoritative until local soak completes.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {"tsc" | "tsgo"}
 */
export function resolveTypecheckEngine(env = process.env) {
  const raw = (env?.MBE_TYPECHECK_ENGINE ?? "").trim().toLowerCase();
  if (raw === "" || raw === "tsc") return "tsc";
  if (raw === "tsgo") return "tsgo";
  throw new Error(
    `Invalid MBE_TYPECHECK_ENGINE value "${env.MBE_TYPECHECK_ENGINE}"; expected "tsc" or "tsgo"`
  );
}

/**
 * Resolve `typescript/bin/tsc` from `cwd`'s package first, falling back to
 * `scripts/` (same lookup order as `typecheck-covers-tests.test.mjs`).
 *
 * @param {string} cwd
 * @returns {string}
 */
export function resolveTscBin(cwd) {
  let lastError;
  for (const dir of [cwd, SCRIPTS_DIR]) {
    try {
      return createRequire(join(dir, "package.json")).resolve("typescript/bin/tsc");
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Could not resolve typescript/bin/tsc from ${cwd}`, { cause: lastError });
}

/**
 * Resolve `@typescript/native-preview/bin/tsgo` from `cwd`'s package first,
 * falling back to `scripts/`.
 *
 * @param {string} cwd
 * @returns {string}
 */
export function resolveTsgoBin(cwd) {
  let lastError;
  for (const dir of [cwd, SCRIPTS_DIR]) {
    try {
      const pkgJsonPath = createRequire(join(dir, "package.json")).resolve(
        "@typescript/native-preview/package.json"
      );
      const binPath = resolve(dirname(pkgJsonPath), "bin", "tsgo");
      if (existsSync(binPath)) return binPath;
      lastError = new Error(`Missing tsgo binary at ${binPath}`);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Could not resolve @typescript/native-preview bin/tsgo from ${cwd}`, {
    cause: lastError,
  });
}

/**
 * Resolve the compiler binary for `engine`, falling back to `tsc` with a
 * stderr warning when `tsgo` is requested but unavailable.
 *
 * @param {"tsc" | "tsgo"} engine
 * @param {string} cwd
 * @param {{
 *   tscBin?: string,
 *   tsgoBin?: string,
 *   resolveTsgo?: (cwd: string) => string,
 *   writeStderr: (text: string) => void,
 * }} options
 * @returns {string}
 */
function resolveCompilerBin(engine, cwd, options) {
  if (options.tscBin) return options.tscBin;
  if (engine !== "tsgo") return resolveTscBin(cwd);
  if (options.tsgoBin) return options.tsgoBin;
  try {
    return (options.resolveTsgo ?? resolveTsgoBin)(cwd);
  } catch (error) {
    options.writeStderr(
      `[run-typecheck] tsgo unavailable (${error.message}); falling back to tsc\n`
    );
    return resolveTscBin(cwd);
  }
}

/**
 * Run one `<compiler> --noEmit -p <project>` process and buffer its output.
 *
 * @param {string} compilerBin
 * @param {string} project
 * @param {string} cwd
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<{ project: string, status: number, stdout: string, stderr: string }>}
 */
function runOne(compilerBin, project, cwd, env) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [compilerBin, "--noEmit", "-p", project], {
      cwd,
      env,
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
 *   env?: NodeJS.ProcessEnv,
 *   tscBin?: string,
 *   tsgoBin?: string,
 *   resolveTsgo?: (cwd: string) => string,
 *   writeStdout?: (text: string) => void,
 *   writeStderr?: (text: string) => void,
 * }} [options]
 * @returns {Promise<number>} 0 if every project succeeded, 1 otherwise
 */
export async function runTypecheckProjects(projects, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const writeStdout = options.writeStdout ?? ((text) => process.stdout.write(text));
  const writeStderr = options.writeStderr ?? ((text) => process.stderr.write(text));

  if (!Array.isArray(projects) || projects.length === 0) {
    writeStderr("Usage: node scripts/run-typecheck.mjs <tsconfig> [<tsconfig> ...]\n");
    return 1;
  }

  let engine;
  try {
    engine = resolveTypecheckEngine(env);
  } catch (error) {
    writeStderr(`${error.message}\n`);
    return 1;
  }

  const compilerBin = resolveCompilerBin(engine, cwd, { ...options, writeStderr });
  const results = await Promise.all(
    projects.map((project) => runOne(compilerBin, project, cwd, env))
  );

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
