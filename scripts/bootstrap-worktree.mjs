#!/usr/bin/env node

/**
 * bootstrap-worktree.mjs — decides whether a worktree needs
 * `pnpm install` / a `turbo build` of dist-consumed packages before tests,
 * typecheck, or an app dev server can run in it (docs/features/bootstrap-worktree).
 *
 * Pure core (WO-6): `decideBootstrapSteps` and `distConsumedPackages`.
 * Probes + CLI (WO-7): thin `fs` wrappers that feed the pure core, plus a
 * `--check`-aware entrypoint invoked as `pnpm bootstrap:worktree`. The
 * probes reuse `dep-graph-discovery.mjs`'s workspace-glob parsing (the
 * same no-yaml-dep `pnpm-workspace.yaml` reader every other
 * workspace-enumerating check in this repo uses) rather than re-parsing it
 * here.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { discoverWorkspaceGlobs, resolveGlob } from "./dep-graph-discovery.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const DIST_ENTRYPOINT_KEYS = ["main", "module", "types", "exports"];

/**
 * True when a package.json entrypoint value (string, or an object of
 * string leaves — the exports map shape) resolves under dist/ anywhere.
 */
function resolvesUnderDist(value) {
  if (typeof value === "string") {
    return value.replace(/^\.\//, "").startsWith("dist/");
  }
  if (value && typeof value === "object") {
    return Object.values(value).some(resolvesUnderDist);
  }
  return false;
}

/**
 * Collects concrete relative `dist/...` entrypoint paths declared by a
 * package.json's `main`, `module`, `types`, and nested `exports` fields.
 * Wildcard patterns (containing `*`) and non-`dist/` paths are skipped;
 * leading `./` is stripped and results are deduplicated in declaration order.
 */
export function distEntrypointPaths(json) {
  if (!json || typeof json !== "object") return [];
  const seen = new Set();
  const collect = (value) => {
    if (typeof value === "string") {
      const normalized = value.replace(/^\.\//, "");
      if (normalized.startsWith("dist/") && !normalized.includes("*")) {
        seen.add(normalized);
      }
      return;
    }
    if (value && typeof value === "object") {
      for (const child of Object.values(value)) collect(child);
    }
  };
  for (const key of DIST_ENTRYPOINT_KEYS) collect(json[key]);
  return [...seen];
}

/**
 * Pure filter over parsed workspace package.json descriptors
 * (`{ name, dir, json }`) → the subset that consume their own `dist/`
 * build output via main/module/types/exports. Returns `{ name, dir }`.
 */
export function distConsumedPackages(workspacePkgs) {
  if (!Array.isArray(workspacePkgs)) {
    throw new TypeError("distConsumedPackages: workspacePkgs must be an array");
  }
  return workspacePkgs
    .filter(({ json }) => DIST_ENTRYPOINT_KEYS.some((key) => resolvesUnderDist(json?.[key])))
    .map(({ name, dir }) => ({ name, dir }));
}

const DEP_FIELDS = ["dependencies", "devDependencies", "peerDependencies"];

/**
 * Pure filter: given all workspace packages and one or more target package
 * names, returns the subset of `distConsumedPackages` in the transitive
 * workspace dependency closure of those targets (inclusive).
 *
 * Fails closed: if `targets` is empty, returns all dist-consumed packages;
 * if any target name is not found in `workspacePkgs`, returns all
 * dist-consumed packages so a typo or renamed package never leaves a consumer
 * missing its dist.
 */
export function filterDistPackagesForTargets(workspacePkgs, targets = []) {
  const allDist = distConsumedPackages(workspacePkgs);
  if (!Array.isArray(targets) || targets.length === 0) return allDist;

  const byName = new Map(workspacePkgs.map((pkg) => [pkg.name, pkg]));
  if (targets.some((name) => !byName.has(name))) return allDist;

  const closure = new Set();
  const queue = [...targets];
  while (queue.length > 0) {
    const current = queue.pop();
    if (closure.has(current)) continue;
    closure.add(current);
    const pkg = byName.get(current);
    if (!pkg?.json) continue;
    for (const field of DEP_FIELDS) {
      const deps = pkg.json[field];
      if (!deps || typeof deps !== "object") continue;
      for (const depName of Object.keys(deps)) {
        if (byName.has(depName) && !closure.has(depName)) {
          queue.push(depName);
        }
      }
    }
  }
  return allDist.filter(({ name }) => closure.has(name));
}

/**
 * Parse CLI flags for bootstrap-worktree.
 * Supports `--check` and repeatable `--filter <pkg>` / `--filter=<pkg1>,<pkg2>`.
 */
export function parseBootstrapArgs(argv = []) {
  let checkOnly = false;
  const filters = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      checkOnly = true;
    } else if (arg === "--filter" && argv[i + 1]) {
      for (const item of argv[++i].split(",")) {
        const trimmed = item.trim();
        if (trimmed) filters.push(trimmed);
      }
    } else if (arg.startsWith("--filter=")) {
      for (const item of arg.slice("--filter=".length).split(",")) {
        const trimmed = item.trim();
        if (trimmed) filters.push(trimmed);
      }
    }
  }
  return { checkOnly, filters };
}

/**
 * Pure decision: ordered bootstrap steps from three probed facts. Install
 * is decided by `!hasNodeModules || lockNewer`; build by
 * `missingDists.length > 0`. Install always precedes build. Fails closed
 * on invalid input rather than guessing (the `classifyBuildFreshness`
 * discipline — gotchas.md § Build / pnpm / turbo).
 */
export function decideBootstrapSteps({ hasNodeModules, lockNewer, missingDists }) {
  if (typeof hasNodeModules !== "boolean") {
    throw new TypeError("decideBootstrapSteps: hasNodeModules must be a boolean");
  }
  if (typeof lockNewer !== "boolean") {
    throw new TypeError("decideBootstrapSteps: lockNewer must be a boolean");
  }
  if (!Array.isArray(missingDists)) {
    throw new TypeError("decideBootstrapSteps: missingDists must be an array");
  }

  const steps = [];
  if (!hasNodeModules || lockNewer) {
    steps.push({ step: "install" });
  }
  if (missingDists.length > 0) {
    steps.push({ step: "build", packages: missingDists });
  }
  return steps;
}

// ---------------------------------------------------------------------------
// Probes (thin fs layer) — exposed for tests but not unit-tested beyond
// smoke per architecture.md §1: each is a direct fs.statSync/existsSync
// wrapper, so the pure-core tests above already cover the decision logic
// they feed.
// ---------------------------------------------------------------------------

/** Does `<repoRoot>/node_modules` exist at all? */
export function hasNodeModulesProbe(repoRoot = REPO_ROOT) {
  return existsSync(join(repoRoot, "node_modules"));
}

/**
 * Is `pnpm-lock.yaml` newer than pnpm's own install receipt
 * (`node_modules/.modules.yaml`)? Falls back to the `node_modules` dir
 * mtime when the receipt is absent — no content hashing, pnpm itself
 * reconciles on install (architecture.md assumptions).
 */
export function isLockNewerProbe(repoRoot = REPO_ROOT) {
  const lockPath = join(repoRoot, "pnpm-lock.yaml");
  if (!existsSync(lockPath)) return false;

  const receiptPath = join(repoRoot, "node_modules", ".modules.yaml");
  const fallbackPath = join(repoRoot, "node_modules");
  const statPath = existsSync(receiptPath) ? receiptPath : fallbackPath;
  if (!existsSync(statPath)) return false;

  return statSync(lockPath).mtimeMs > statSync(statPath).mtimeMs;
}

/**
 * Parsed `{ name, dir, json }` descriptors for every workspace package,
 * via the same `pnpm-workspace.yaml` glob reader `check-changeset-tree.mjs`
 * and the dep-graph generators already use — no duplicate parser here.
 */
export function listWorkspacePackagesProbe(repoRoot = REPO_ROOT) {
  const globs = discoverWorkspaceGlobs(repoRoot);
  return globs.flatMap((glob) =>
    resolveGlob(glob, repoRoot).map(({ pkgJsonPath, wsDir }) => {
      const json = JSON.parse(readFileSync(pkgJsonPath, "utf-8"));
      return { name: json.name, dir: wsDir, json };
    })
  );
}

/**
 * Names of dist-consuming workspace packages whose `dist/` directory is
 * missing — the `missingDists` input `decideBootstrapSteps` expects.
 * When `filters` is non-empty, restricts to the transitive workspace
 * dependencies of those target package names (failing closed if unknown).
 */
export function missingDistsProbe(repoRoot = REPO_ROOT, filters = []) {
  const workspacePkgs = listWorkspacePackagesProbe(repoRoot);
  const jsonByName = new Map(workspacePkgs.map((pkg) => [pkg.name, pkg.json]));
  const consumers = filterDistPackagesForTargets(workspacePkgs, filters);
  return consumers
    .filter(({ name, dir }) => {
      if (!existsSync(join(repoRoot, dir, "dist"))) return true;
      const entrypoints = distEntrypointPaths(jsonByName.get(name));
      return entrypoints.some((entry) => !existsSync(join(repoRoot, dir, entry)));
    })
    .map(({ name }) => name);
}

/** Runs the three probes above and decides the bootstrap steps for `repoRoot`. */
export function probeBootstrapSteps(repoRoot = REPO_ROOT, filters = []) {
  return decideBootstrapSteps({
    hasNodeModules: hasNodeModulesProbe(repoRoot),
    lockNewer: isLockNewerProbe(repoRoot),
    missingDists: missingDistsProbe(repoRoot, filters),
  });
}

// ---------------------------------------------------------------------------
// CLI — no-args runs the decided steps; `--check` only prints them (the
// hook's probe, WO-8). Non-zero exit only when an executed step itself
// fails; the no-op path spawns no pnpm/turbo at all (SC-2).
// ---------------------------------------------------------------------------

/** One line per decided step, or the fixed no-op line when `steps` is `[]`. */
export function formatBootstrapDecision(steps) {
  if (steps.length === 0) return "bootstrap-worktree: nothing to do.";
  const parts = steps.map((step) =>
    step.step === "install" ? "install" : `build (${step.packages.join(", ")})`
  );
  return `bootstrap-worktree: pending — ${parts.join(", then ")}.`;
}

function runBootstrapStep(step, repoRoot, exec) {
  if (step.step === "install") {
    exec("pnpm", ["install", "--frozen-lockfile"], { cwd: repoRoot, stdio: "inherit" });
    return;
  }
  const filters = step.packages.map((pkg) => `--filter=${pkg}`);
  exec("pnpm", ["exec", "turbo", "run", "build", ...filters], {
    cwd: repoRoot,
    stdio: "inherit",
  });
}

const WORKTREE_HOOKS_PATH = ".husky/_";

/**
 * A linked worktree inherits the shared `core.hooksPath`, which may be an
 * absolute path into the MAIN checkout's `.husky/_` — so the branch's own hook
 * edits never run (#9067). Pin a per-worktree relative path (resolved against
 * the worktree top level) via `extensions.worktreeConfig` + `--worktree`.
 * Returns true when it changed anything; false in the main checkout or when
 * already set. The main checkout's config is never written.
 */
export function ensureWorktreeHooksPath(repoRoot = REPO_ROOT, options = {}) {
  const {
    installHooks = installHuskyHooks,
    warn = (msg) => process.stderr.write(`${msg}\n`),
    sleep = sleepSync,
  } = options;
  const git = (...args) => runGit(repoRoot, args);
  const gitDir = git("rev-parse", "--path-format=absolute", "--git-dir");
  const commonDir = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  if (gitDir === commonDir) return false;

  // `git config --get` exits 1 for an unset key, so read stdout without
  // throwing. Without the extension, `--worktree` reads the shared config,
  // where husky's relative value already resolves per worktree.
  const current = spawnSync(
    "git",
    ["-C", repoRoot, "config", "--worktree", "--get", "core.hooksPath"],
    { encoding: "utf8" }
  ).stdout.trim();
  if (current === WORKTREE_HOOKS_PATH && hasHooksDir(repoRoot)) return false;

  // `.husky/_` is generated + gitignored: a fresh worktree lacks it, and a
  // hooksPath pointing at nothing makes every hook silently skip (#9111).
  if (!hasHooksDir(repoRoot)) {
    try {
      installHooks(repoRoot);
    } catch (err) {
      warn(`bootstrap-worktree: husky install failed: ${err.message}`);
    }
  }
  if (!hasHooksDir(repoRoot)) {
    warn(
      `bootstrap-worktree: WARNING: ${WORKTREE_HOOKS_PATH} could not be created in ${repoRoot}; ` +
        "keeping the inherited core.hooksPath (hooks may be stale or inert). Run `pnpm exec husky`."
    );
    return false;
  }

  withLockRetry(() => runGit(repoRoot, ["config", "extensions.worktreeConfig", "true"]), sleep);
  withLockRetry(
    () => runGit(repoRoot, ["config", "--worktree", "core.hooksPath", WORKTREE_HOOKS_PATH]),
    sleep
  );
  return true;
}

function runGit(repoRoot, args) {
  const res = spawnSync("git", ["-C", repoRoot, ...args], { encoding: "utf8" });
  if (res.status !== 0) {
    const err = new Error(`git ${args.join(" ")}: ${(res.stderr || "").trim()}`);
    err.stderr = res.stderr || "";
    throw err;
  }
  return res.stdout.trim();
}

const LOCK_RETRIES = 5;
const LOCK_BACKOFF_MS = 200;

/** Retry `fn` while git reports `could not lock config file` (parallel bootstraps share .git/config). */
function withLockRetry(fn, sleep) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return fn();
    } catch (err) {
      const locked = /could not lock config file/.test(err.stderr ?? err.message);
      if (!locked || attempt >= LOCK_RETRIES) throw err;
      sleep(LOCK_BACKOFF_MS * (attempt + 1));
    }
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Non-empty `<repoRoot>/.husky/_` (husky's generated stubs). */
function hasHooksDir(repoRoot) {
  try {
    return readdirSync(join(repoRoot, WORKTREE_HOOKS_PATH)).length > 0;
  } catch {
    return false;
  }
}

/** Generate `.husky/_` for this tree via the repo's own husky (`prepare` script). */
function installHuskyHooks(repoRoot) {
  execFileSync("pnpm", ["exec", "husky"], { cwd: repoRoot, stdio: "inherit" });
}

/** True when the hooks dir git will use in `repoRoot` exists and has hooks in it. */
export function hooksActive(repoRoot = REPO_ROOT) {
  try {
    const dir = runGit(repoRoot, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"]);
    return readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

/**
 * Symlink `<worktree>/.turbo/cache` to the main checkout's `.turbo/cache` so
 * fresh linked worktrees inherit a warm Turborepo cache instead of running cold
 * builds/lints/typechecks/tests. Content-addressed tarballs in `.turbo/cache`
 * are safe to share across worktrees, and removing a worktree only removes the
 * symlink. Returns `true` when it created the symlink; `false` in the main
 * checkout, when `.turbo/cache` already exists locally, or outside git.
 */
export function ensureSharedTurboCache(repoRoot = REPO_ROOT) {
  let gitDir;
  let commonDir;
  try {
    gitDir = runGit(repoRoot, ["rev-parse", "--path-format=absolute", "--git-dir"]);
    commonDir = runGit(repoRoot, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  } catch {
    return false;
  }
  if (!gitDir || !commonDir || gitDir === commonDir) return false;

  const mainRoot = dirname(commonDir);
  const sharedCache = join(mainRoot, ".turbo", "cache");
  const localTurbo = join(repoRoot, ".turbo");
  const localCache = join(localTurbo, "cache");

  try {
    lstatSync(localCache);
    return false;
  } catch (err) {
    if (err?.code !== "ENOENT") return false;
  }

  try {
    mkdirSync(sharedCache, { recursive: true });
    mkdirSync(localTurbo, { recursive: true });
    symlinkSync(sharedCache, localCache, "dir");
    return true;
  } catch {
    return false;
  }
}

export function runBootstrap(argv = [], { repoRoot = REPO_ROOT, exec = execFileSync } = {}) {
  const { checkOnly, filters } = parseBootstrapArgs(argv);
  const steps = probeBootstrapSteps(repoRoot, filters);

  process.stdout.write(`${formatBootstrapDecision(steps)}\n`);
  if (checkOnly) return;

  // Link shared .turbo/cache BEFORE build steps so turbo run build gets instant cache hits.
  if (ensureSharedTurboCache(repoRoot)) {
    process.stdout.write("bootstrap-worktree: linked shared .turbo/cache from main checkout.\n");
  }

  for (const step of steps) {
    runBootstrapStep(step, repoRoot, exec);
  }

  // After install: husky's `prepare` (re)writes the shared hooksPath.
  if (ensureWorktreeHooksPath(repoRoot)) {
    process.stdout.write(
      `bootstrap-worktree: set per-worktree core.hooksPath=${WORKTREE_HOOKS_PATH}.\n`
    );
  }
  process.stdout.write(
    `bootstrap-worktree: hooks active: ${hooksActive(repoRoot) ? "yes" : "no"}\n`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    runBootstrap(process.argv.slice(2));
  } catch (err) {
    console.error(`[bootstrap-worktree] Error: ${err.message}`);
    process.exit(1);
  }
}
