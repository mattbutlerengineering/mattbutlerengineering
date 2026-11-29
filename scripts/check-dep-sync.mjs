#!/usr/bin/env node

/**
 * Dependency Sync Audit — the `Dependency Sync` CI gate (ci.yml job
 * `static-checks`, step `Dependency Sync`).
 *
 * Fail-closed accounting: the original version only counted gaps found in the
 * success branch, so a run where depcheck failed for every package (registry
 * blip, npx resolution failure, non-zero exit with empty stdout) printed one
 * ⚠️ per package and then `✅ Workspace dependency sync verified.` with exit
 * 0 — a gate that audited zero packages was indistinguishable from one that
 * audited all of them and found nothing. Now every package resolves to an
 * explicit outcome (clean / gaps / failed-to-audit) and the exit code
 * reflects all three, plus a positive audited count: zero packages
 * discovered is a failure, never a pass.
 *
 * The decision layer is pure (`classifyDepcheckResult`, `evaluateDepSync`)
 * per the repo shape in ci-gate-status.mjs / agent-core-build-freshness.mjs;
 * the CLI below is a thin walker that shells out and prints.
 */

import { execFile } from "node:child_process";
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const DIRS = ["apps", "packages", "services", "tools"];

/**
 * Exact-version pin — same class as the Pulumi CLI runner-image float
 * (gotchas.md § Pulumi / R2, pulumi-cli-pin.test.mjs): a bare `npx depcheck`
 * runs whatever the registry serves at run time, so a future major that
 * restructures its JSON output would flip this gate's meaning with a
 * zero-diff push. Bump deliberately, with the shape-drift test alongside.
 */
export const DEPCHECK_SPEC = "depcheck@1.4.7";

/**
 * The one `npx` call this gate makes (#10009).
 *
 * `npx <spec> <pkg> --json` per package paid npm's resolution twice over:
 * measured on this workspace, `npx depcheck@1.4.7 --help` is 4.7s of pure npm
 * startup against 4.4s for depcheck's whole analysis of a package, so 28
 * packages spent more time resolving the tool than auditing. npm exec installs
 * the pinned spec once and prepends its `node_modules/.bin` to PATH, so a
 * child `node -e` can hand back the absolute path of depcheck's own entry
 * point through node's resolver; every audit then spawns that file directly.
 *
 * Resolution stays a single serial call, which is also what #10226 needs: a
 * cold `~/.npm/_npx` must be populated once, not by 4 concurrent installers
 * racing in the same directory.
 */
export const RESOLVE_SNIPPET = [
  "const { delimiter, resolve: r } = require('node:path');",
  "const roots = (process.env.PATH || '').split(delimiter).filter(Boolean)",
  ".map((d) => r(d, '..', '..'));",
  // `process.stdout.write`, not `console.log`: this file is scanned by
  // scripts/check-ai-antipatterns.mjs, whose `consoleLogs` ratchet counts the
  // literal wherever it appears, quoted snippet included.
  "process.stdout.write(require.resolve('depcheck/bin/depcheck.js', { paths: roots }) + '\\n');",
].join("");

export const RESOLVE_ARGS = [
  "--yes",
  "--package",
  DEPCHECK_SPEC,
  "--",
  "node",
  "-e",
  RESOLVE_SNIPPET,
];

/**
 * How many packages are audited at once.
 *
 * One depcheck invocation per package, in series, measured 149s over this
 * workspace's 28 packages locally and 1m52s as ci.yml's `Dependency Sync`
 * step — nearly the whole of the former `repo-checks` job, and ~6% of a PR run's
 * runner minutes, which is what the fan-out wave's queue wait is drawn from
 * (#10009). Each invocation spends most of its time waiting (npx resolution,
 * then walking and parsing one package's files), so the bound sits above the
 * runner's 2 cores. Measured locally over the same 28 packages: 149s serial,
 * 83s at 2, 48s at 4, 50s at 6, 49s at 8 — it plateaus at 4, so raising it
 * further only adds concurrent node processes. It is a bound, not a target:
 * fewer packages than this simply run all at once.
 */
export const AUDIT_CONCURRENCY = 4;

/**
 * Classify one depcheck invocation's stdout into an explicit outcome.
 *
 * A payload that parses but carries no `missing` object is `failed`, not
 * clean: a future depcheck major that renames or restructures its JSON would
 * otherwise make `Object.keys(undefined || {})` report every package as
 * matched — green, hollow, and permanently so, with no parse error to trip
 * anything.
 *
 * @param {string} stdout raw stdout from `npx depcheck <pkg> --json`
 * @returns {{ outcome: "clean" } | { outcome: "gaps", missing: string[] } | { outcome: "failed", reason: string }}
 */
export function classifyDepcheckResult(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { outcome: "failed", reason: "Could not parse JSON output." };
  }
  const missing = parsed?.missing;
  if (missing === null || typeof missing !== "object" || Array.isArray(missing)) {
    return {
      outcome: "failed",
      reason: "Payload has no `missing` object — depcheck output shape drift.",
    };
  }
  const names = Object.keys(missing);
  return names.length > 0 ? { outcome: "gaps", missing: names } : { outcome: "clean" };
}

/**
 * Reduce per-package outcomes to the gate verdict. Pure: the exit code and
 * final line derive entirely from this.
 *
 * @param {Array<{ outcome: "clean" | "gaps" | "failed", missing?: string[] }>} outcomes
 */
export function evaluateDepSync(outcomes) {
  const discovered = outcomes.length;
  const clean = outcomes.filter((o) => o.outcome === "clean").length;
  const failed = outcomes.filter((o) => o.outcome === "failed").length;
  const gaps = outcomes
    .filter((o) => o.outcome === "gaps")
    .reduce((total, o) => total + o.missing.length, 0);
  return {
    discovered,
    audited: discovered - failed,
    clean,
    failed,
    gaps,
    ok: discovered > 0 && failed === 0 && gaps === 0,
  };
}

/**
 * The absolute path `RESOLVE_ARGS` printed, or null.
 *
 * npm writes its own notices (`npm warn exec ...`) to stdout, so the path is
 * the last non-empty line, not the first. Anything that is not an absolute
 * path is null rather than a guess: a wrong path here would spawn whatever
 * else answers that name, which is the opposite of the exact-version pin.
 *
 * @param {string} stdout
 * @returns {string | null}
 */
export function parseResolvedBin(stdout) {
  const lines = String(stdout ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const last = lines[lines.length - 1];
  return last && isAbsolute(last) ? last : null;
}

/**
 * Paths whose change can move the audit's verdict for a package the diff does
 * not otherwise touch: the workspace's shape (which directories are packages
 * and what the root hoists) and this script's own depcheck pin.
 */
const WIDENING_PATHS = new Set([
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "package.json",
  "scripts/check-dep-sync.mjs",
  // depcheck finds its config through cosmiconfig's `search(<package dir>)`,
  // which ASCENDS to the repo root -- so a root config re-verdicts every
  // package, including ones the diff never touched. Verified against the
  // pinned depcheck 1.4.7: a root `.depcheckrc.json` of `{"skipMissing":true}`
  // turns a real `missing` into none, from any cwd.
  //
  // These are cosmiconfig 7.1.0's 15 `searchPlaces` for moduleName `depcheck`
  // minus `package.json`, which is already above (cosmiconfig reads its
  // `depcheck` key). The list is deliberately the WHOLE set rather than the
  // plausible subset: depcheck overrides only the `.js` loader with
  // `() => null`, so `.cjs` and every `.config/*.{json,yaml,yml}` form loads
  // for real. `depcheck.config.mjs` is NOT a search place and is left out.
  ".depcheckrc",
  ".depcheckrc.json",
  ".depcheckrc.yaml",
  ".depcheckrc.yml",
  ".depcheckrc.js",
  ".depcheckrc.cjs",
  ".config/depcheckrc",
  ".config/depcheckrc.json",
  ".config/depcheckrc.yaml",
  ".config/depcheckrc.yml",
  ".config/depcheckrc.js",
  ".config/depcheckrc.cjs",
  "depcheck.config.js",
  "depcheck.config.cjs",
]);

/**
 * A depcheck config at ANY depth. cosmiconfig ascends from each package dir, so
 * `packages/.depcheckrc.json` or `tools/.config/depcheckrc` applies to every
 * package below it, not just to a package the diff names (#10631).
 */
const DEPCHECK_CONFIG_AT_ANY_DEPTH =
  /(^|\/)(\.depcheckrc(\.(json|ya?ml|js|cjs))?|\.config\/depcheckrc(\.(json|ya?ml|js|cjs))?|depcheck\.config\.c?js)$/;

/**
 * Decide which packages a pull request's diff can have taken out of sync.
 *
 * A package's verdict is a function of exactly two things: its own
 * `package.json` and its own sources. So a package no path in the diff touches
 * carries the verdict `main` already recorded for it on the push that merged
 * it, and re-running depcheck over it buys nothing (#10009).
 *
 * Fails CLOSED in every case it cannot account for — no diff, a path naming a
 * package discovery does not know (added or removed by this very diff), or a
 * widening path. "Widen" is always the safe direction here: it costs runner
 * seconds, where narrowing wrongly would drop a package out of the audit.
 *
 * @param {readonly string[] | null | undefined} changedFiles repo-relative paths
 * @param {readonly string[]} packageLabels every discovered `<dir>/<name>` label
 * @returns {{scope:"all",reason:string}|{scope:"subset",labels:string[]}}
 */
export function resolveAuditScope(changedFiles, packageLabels) {
  const files = Array.isArray(changedFiles) ? changedFiles.map((f) => String(f).trim()) : [];
  if (files.filter(Boolean).length === 0) {
    return { scope: "all", reason: "no diff was supplied" };
  }
  const known = new Set(packageLabels);
  const touched = new Set();
  for (const file of files) {
    if (!file) continue;
    if (WIDENING_PATHS.has(file) || DEPCHECK_CONFIG_AT_ANY_DEPTH.test(file)) {
      return { scope: "all", reason: `${file} changed` };
    }
    // `git diff --name-only` QUOTES any path with a non-ASCII or control byte
    // (`core.quotePath` defaults to true), e.g. `"apps/a/src/caf\303\251.tsx"`.
    // Such a path cannot be split into a package label, so it is an
    // unaccounted case and must widen -- the scope step also passes
    // `-c core.quotePath=false`, and this is the second line of defence.
    if (file.startsWith('"') || file.includes("\\")) {
      return { scope: "all", reason: `${file} is a quoted or escaped path` };
    }
    const parts = file.split("/");
    if (parts.length < 3 || !DIRS.includes(parts[0])) continue;
    const label = `${parts[0]}/${parts[1]}`;
    if (!known.has(label)) {
      return { scope: "all", reason: `${file} names no discovered package` };
    }
    touched.add(label);
  }
  // Discovery order, not diff order, so the audit log reads the same way it
  // does on a full run.
  return { scope: "subset", labels: packageLabels.filter((label) => touched.has(label)) };
}

/**
 * Read the scope the workflow handed over in `DEP_SYNC_SCOPE`. Absent, empty
 * or `all` means the full audit, which is what every caller that does not set
 * the variable (a local run, a push to `main`) gets. `none` is a deliberate
 * empty scope. Anything else is a comma-separated label list, and a label no
 * discovered package carries widens back to the full audit rather than
 * silently auditing fewer packages than the caller asked for.
 *
 * @param {string | undefined} value
 * @param {readonly string[]} packageLabels
 * @returns {{scope:"all",reason:string}|{scope:"subset",labels:string[]}}
 */
export function parseScopeEnv(value, packageLabels) {
  const raw = String(value ?? "").trim();
  if (raw === "" || raw.toLowerCase() === "all") {
    return { scope: "all", reason: raw === "" ? "DEP_SYNC_SCOPE is unset" : "DEP_SYNC_SCOPE=all" };
  }
  if (raw.toLowerCase() === "none") return { scope: "subset", labels: [] };
  const asked = raw
    .split(",")
    .map((label) => label.trim())
    .filter(Boolean);
  const known = new Set(packageLabels);
  const unknown = asked.filter((label) => !known.has(label));
  if (unknown.length > 0) {
    return { scope: "all", reason: `DEP_SYNC_SCOPE named unknown packages: ${unknown.join(", ")}` };
  }
  return { scope: "subset", labels: packageLabels.filter((label) => asked.includes(label)) };
}

/** Walk apps/packages/services/tools for directories with a package.json. */
function discoverPackages(root) {
  const found = [];
  for (const dir of DIRS) {
    const dirPath = join(root, dir);
    if (!existsSync(dirPath)) continue;
    for (const dirent of readdirSync(dirPath, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      const pkgPath = join(dirPath, dirent.name);
      if (!existsSync(join(pkgPath, "package.json"))) continue;
      found.push({ label: `${dir}/${dirent.name}`, path: pkgPath });
    }
  }
  return found;
}

const execFileAsync = promisify(execFile);

/**
 * Audit `items` through `audit`, at most `concurrency` at a time, returning
 * one result per item at the item's own index. Order is by index, not by
 * completion, so a slow package cannot be credited with a fast one's outcome.
 *
 * @template T, R
 * @param {readonly T[]} items
 * @param {(item: T) => Promise<R>} audit
 * @param {number} concurrency
 * @returns {Promise<R[]>}
 */
export async function auditPackages(items, audit, concurrency) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await audit(items[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker)
  );
  return results;
}

/**
 * Run depcheck for one package and classify it. depcheck with `--json` writes
 * its result to stdout even when it finds missing deps (its own exit code is
 * non-zero then), and execFile rejects on a non-zero exit — so stdout is read
 * off the rejection too, keeping classification on stdout exactly as the
 * serial version did.
 *
 * `bin` is the entry point `resolveDepcheck` handed back, spawned directly: no
 * shell (nothing here is a shell construct, and package paths stay literal)
 * and no second npm resolution.
 *
 * @param {{ label: string, path: string }} pkg
 * @param {string} bin absolute path to depcheck's own entry point
 */
async function auditPackage(pkg, bin) {
  let stdout;
  let stderr;
  try {
    ({ stdout, stderr } = await execFileAsync(bin, [pkg.path, "--json"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }));
  } catch (error) {
    stdout = error?.stdout ?? "";
    stderr = error?.stderr ?? "";
  }
  return { pkg, stdout, stderr, result: classifyDepcheckResult(stdout) };
}

/**
 * Install the pinned depcheck once, serially, and return the path the audits
 * will spawn (#10226, #10009).
 *
 * On a cold runner the `~/.npm/_npx` cache has no depcheck, so concurrent
 * `npx` processes would install it into the same directory at once and one
 * would read a package.json another is still writing
 * (ERR_INVALID_PACKAGE_CONFIG). This call populates the cache, and its output
 * is the entry point every later audit runs directly.
 *
 * Fail-closed, like every other outcome in this gate: a resolution that fails,
 * prints nothing, or names a path that is not there returns `ok: false` and
 * the caller exits non-zero. It never falls back to a different depcheck.
 *
 * @returns {Promise<{ ok: true, bin: string } | { ok: false, reason: string }>}
 */
export async function resolveDepcheck() {
  let stdout;
  try {
    ({ stdout } = await execFileAsync("npx", RESOLVE_ARGS, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }));
  } catch (error) {
    return { ok: false, reason: String(error?.stderr || error?.message || "").trim() };
  }
  const bin = parseResolvedBin(stdout);
  if (!bin) return { ok: false, reason: "Resolution printed no absolute path." };
  if (!existsSync(bin)) return { ok: false, reason: `Resolved path is not there: ${bin}` };
  return { ok: true, bin };
}

/**
 * `--scope-from <file>`: print the scope a diff implies, for a workflow step to
 * hand back to the audit through `DEP_SYNC_SCOPE`. Runs no audit and resolves
 * no depcheck, so it costs one node start. Prints `all` on any read failure.
 *
 * @param {string} root
 * @param {string} file path to a newline-separated list of changed paths
 * @returns {string}
 */
function scopeFromDiffFile(root, file) {
  let changed;
  try {
    changed = readFileSync(file, "utf8").split("\n");
  } catch (error) {
    console.error(`could not read ${file}: ${String(error?.message || error)} — scoping to all`);
    return "all";
  }
  const scope = resolveAuditScope(
    changed,
    discoverPackages(root).map((pkg) => pkg.label)
  );
  if (scope.scope === "all") return "all";
  return scope.labels.length === 0 ? "none" : scope.labels.join(",");
}

async function run() {
  const root = resolve(process.cwd());

  const scopeFromIndex = process.argv.indexOf("--scope-from");
  if (scopeFromIndex !== -1) {
    console.log(scopeFromDiffFile(root, process.argv[scopeFromIndex + 1] ?? ""));
    process.exit(0);
  }

  console.log("🔍 Starting Dependency Sync Audit...");

  const discovered = discoverPackages(root);
  const scope = parseScopeEnv(
    process.env.DEP_SYNC_SCOPE,
    discovered.map((pkg) => pkg.label)
  );
  console.log(
    scope.scope === "all"
      ? `   scope: every workspace package (${scope.reason})`
      : `   scope: ${scope.labels.length} of ${discovered.length} packages — the ones this diff touches (#10009)`
  );

  // `discovered` stays the denominator the verdict reports, so a scoped run
  // can never be mistaken for a full one in the log. Both of these decide
  // before `resolveDepcheck()`, whose `npx` startup is 4.7s of the audit even
  // when there is nothing to audit.
  if (discovered.length === 0) {
    console.error("❌ No workspace packages discovered — the audit ran against nothing.");
    process.exit(1);
  }
  if (scope.scope === "subset" && scope.labels.length === 0) {
    console.log(
      `\n--- Audit Results ---\npackages audited:  0 of ${discovered.length} (no package in this diff)\n` +
        "✅ Nothing in this diff can have changed a package's declared dependencies."
    );
    process.exit(0);
  }

  const resolved = await resolveDepcheck();
  if (!resolved.ok) {
    console.error(`❌ Could not resolve ${DEPCHECK_SPEC} before auditing — failing closed.`);
    if (resolved.reason) console.error(`   ${resolved.reason}`);
    process.exit(1);
  }
  const packages =
    scope.scope === "all"
      ? discovered
      : discovered.filter((pkg) => scope.labels.includes(pkg.label));
  // Reported after the fan-out, in discovery order: interleaving 28 concurrent
  // audits' lines would make the log unreadable.
  const audited = await auditPackages(
    packages,
    (pkg) => auditPackage(pkg, resolved.bin),
    AUDIT_CONCURRENCY
  );
  const outcomes = audited.map((entry) => entry.result);

  for (const { pkg, stdout, stderr, result } of audited) {
    console.log(`\n📦 Auditing ${pkg.label}...`);
    if (result.outcome === "clean") {
      console.log(`   ✅ All imports matched in package.json`);
    } else if (result.outcome === "gaps") {
      console.error(`❌ ERROR: Missing dependencies in ${pkg.label}/package.json:`);
      result.missing.forEach((dep) => console.error(`   - ${dep}`));
    } else {
      console.error(`   ⚠️  Audit failed for ${pkg.label}: ${result.reason}`);
      if (stderr) console.error(`   Stderr: ${stderr.trim()}`);
      if (stdout) console.error(`   Stdout: ${stdout.trim()}`);
    }
  }

  const verdict = evaluateDepSync(outcomes);
  // The denominator is every discovered package, not the scoped batch, so a
  // scoped run can never read as a full one (#10009).
  console.log(
    [
      "\n--- Audit Results ---",
      `packages audited:  ${verdict.audited} of ${discovered.length}`,
      `✅ matched:        ${verdict.clean}`,
      `⚠️  audit failed:   ${verdict.failed}`,
      `❌ missing deps:   ${verdict.gaps}`,
    ].join("\n")
  );

  if (verdict.ok) {
    console.log("✅ Workspace dependency sync verified.");
    process.exit(0);
  }
  if (verdict.failed > 0) {
    console.error(
      `❌ ${verdict.failed} of ${verdict.discovered} packages could not be audited — failing closed.`
    );
  }
  if (verdict.gaps > 0) {
    console.error(`❌ Total dependency gaps found: ${verdict.gaps}`);
  }
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await run();
}
