#!/usr/bin/env node
/**
 * regen.mjs — Regenerate all committed generated artifacts.
 *
 * Usage:
 *   node scripts/regen.mjs            # regenerate everything
 *   node scripts/regen.mjs --check    # exit non-zero if any artifact is stale
 *
 * Entry point for `pnpm regen` and `pnpm regen --check` (see root package.json).
 * Artifact definitions live in regen-manifest.mjs — add new families there.
 */

import { spawnSync, execFile } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { FAMILIES, affectedFamilies } from "./regen-manifest.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const execFileAsync = promisify(execFile);

/** Returns true when all listed paths are unmodified vs. the index. */
function isClean(paths) {
  const result = spawnSync("git", ["diff", "--quiet", "--", ...paths], {
    cwd: ROOT,
    stdio: "pipe",
    shell: false,
  });
  return result.status === 0;
}

/**
 * Run one family's generator command. These write disjoint output files and
 * none reads another's generated artifact, so they're safe to run
 * concurrently (regenFamilies below) — but concurrent `stdio: "inherit"`
 * would interleave their output, so this buffers stdout/stderr instead and
 * returns them for the caller to print once the family is done.
 */
async function regenFamily(family) {
  // The command strings in the manifest are `pnpm ...` invocations.
  // Split on whitespace so we can use execFile without a shell.
  const [cmd, ...args] = family.command.split(/\s+/);
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd: ROOT,
      env: { ...process.env, FORCE_COLOR: "0" },
      maxBuffer: 64 * 1024 * 1024,
    });
    return { family, code: 0, stdout, stderr };
  } catch (error) {
    return {
      family,
      code: error?.code ?? 1,
      stdout: error?.stdout ?? "",
      stderr: error?.stderr ?? "",
    };
  }
}

/**
 * These families have no `--check` mode of their own, so staleness is a
 * git-diff check: it catches drift already materialised in the tree (the
 * generator ran but the result wasn't committed), not an un-regenerated source
 * edit. Acceptable here — each generator has a narrow, single-file source (a
 * schema, design tokens, a dependency manifest) that in practice changes in the
 * same commit as its output.
 */
function runCheck() {
  const stale = FAMILIES.filter((f) => !isClean(f.outputs));

  if (stale.length === 0) {
    console.log("All generated artifacts are up to date.");
    process.exit(0);
    return;
  }

  console.error(`\nStale artifacts detected (${stale.length}):\n`);
  for (const f of stale) {
    console.error(`  [${f.id}]  ${f.label}`);
    console.error(`          fix: ${f.command}\n`);
  }
  process.exit(1);
}

async function runRegen(familyIds = null) {
  let selected = FAMILIES;
  if (Array.isArray(familyIds)) {
    const byId = new Map(FAMILIES.map((f) => [f.id, f]));
    const unknown = familyIds.filter((id) => !byId.has(id));
    if (unknown.length > 0) {
      throw new Error(`Unknown regen family id(s): ${unknown.join(", ")}`);
    }
    selected = familyIds.map((id) => byId.get(id));
  }
  if (selected.length === 0) {
    process.stdout.write("No affected generated artifacts to regenerate.\n");
    return;
  }
  console.log(
    selected.length === FAMILIES.length
      ? "Regenerating all generated artifacts...\n"
      : `Regenerating ${selected.length} affected artifact famil${selected.length === 1 ? "y" : "ies"} (${selected.map((f) => f.id).join(", ")})...\n`
  );
  const results = await Promise.all(selected.map(regenFamily));
  for (const { family, code, stdout, stderr } of results) {
    console.log(`\n[${family.id}] ${family.label}...`);
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);
    if (code !== 0) {
      throw new Error(`[${family.id}] generator exited with code ${code}`);
    }
  }
  console.log("\nDone. All artifacts regenerated.");
}

function parseFamiliesFlag(argv) {
  const eq = argv.find((a) => a.startsWith("--families="));
  if (eq) {
    return eq
      .slice("--families=".length)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const idx = argv.indexOf("--families");
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return null;
}

function parseChangedSinceFlag(argv) {
  const eq = argv.find((a) => a.startsWith("--changed-since="));
  if (eq) {
    const ref = eq.slice("--changed-since=".length).trim();
    return ref || null;
  }
  const idx = argv.indexOf("--changed-since");
  if (idx !== -1 && argv[idx + 1]) {
    const ref = argv[idx + 1].trim();
    return ref || null;
  }
  return null;
}

/**
 * Resolves the manifest family ids requested by CLI flags.
 * `--families` takes precedence over `--changed-since`; omitting both returns
 * `null` (regenerate all families).
 *
 * @param {string[]} argv
 * @returns {string[] | null}
 */
function resolveRequestedFamilies(argv) {
  const explicit = parseFamiliesFlag(argv);
  if (explicit !== null) return explicit;
  const changedSince = parseChangedSinceFlag(argv);
  return changedSince !== null ? resolveChangedSinceFamilies(changedSince) : null;
}

/**
 * Resolves the manifest family ids affected since `baseRef` using a blob-free
 * `--name-only --no-renames` diff. Rejects empty or leading-`-` refs to prevent
 * option injection into `git diff`. Fails closed (returns `null` -> regenerate
 * all families) if `git diff` cannot resolve `baseRef`.
 *
 * @param {string} baseRef
 * @returns {string[] | null}
 */
function resolveChangedSinceFamilies(baseRef) {
  if (typeof baseRef !== "string" || baseRef.length === 0 || baseRef.startsWith("-")) {
    throw new Error(`Invalid --changed-since base ref: ${String(baseRef)}`);
  }
  const result = spawnSync(
    "git",
    ["diff", "--name-only", "--no-renames", "--end-of-options", `${baseRef}...HEAD`],
    {
      cwd: ROOT,
      encoding: "utf8",
      stdio: "pipe",
      shell: false,
    }
  );
  if (result.status !== 0) {
    process.stderr.write(
      `Warning: git diff against ${baseRef} failed (status ${result.status}); regenerating all families.\n`
    );
    return null;
  }
  const changedFiles = String(result.stdout ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return affectedFamilies(changedFiles).map((family) => family.id);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    runCheck();
  } else {
    try {
      const requested = resolveRequestedFamilies(process.argv.slice(2));
      await runRegen(requested);
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  }
}

export {
  runCheck,
  runRegen,
  isClean,
  parseFamiliesFlag,
  parseChangedSinceFlag,
  resolveRequestedFamilies,
  resolveChangedSinceFamilies,
};
