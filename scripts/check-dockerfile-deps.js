#!/usr/bin/env node

/**
 * Architecture fitness test: verifies every @mbe/* dependency declared in
 * a service's package.json is present in its Dockerfile (COPY + build steps).
 *
 * Catches the class of bug where a workspace package is added as a dependency
 * but never included in the Docker build context — works locally via pnpm
 * workspace resolution but fails in production Docker builds.
 *
 * Usage: node scripts/check-dockerfile-deps.js
 * Exit code: 0 if all deps present, 1 if any missing
 */

import { readFileSync, existsSync } from "node:fs";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";
import { resolveWorkspacePackages } from "./check-env-sync.js";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SERVICES = ["users", "reservations", "agent"];

// Config-only packages that don't need full src/build steps in Docker builds
// (they're devDependencies used for tsconfig inheritance, not runtime).
const IGNORED_PACKAGES = new Set(["@mbe/config"]);

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeDockerfileLines(dockerfile) {
  return dockerfile
    .replace(/\\\r?\n/g, " ")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

function toPosixRelative(root, target) {
  return relative(root, target).split(sep).join("/");
}

/**
 * BFS over workspace dependencies starting from a service's package.json.
 * Resolves all packages under `packages/*` (including non-@mbe scopes such as
 * @mattbutlerengineering/rialto). Falls back to `packages/<shortName>` for
 * `@mbe/*` names absent from disk so minimal fixture tests still work.
 */
function collectWorkspaceClosure(pkg, workspacePackages, root, { includeDevDeps = false } = {}) {
  const result = new Map();
  const initial = includeDevDeps
    ? { ...pkg.dependencies, ...pkg.devDependencies }
    : pkg.dependencies;
  const queue = Object.keys(initial ?? {});
  const visited = new Set();

  while (queue.length > 0) {
    const depName = queue.shift();
    if (visited.has(depName)) continue;
    visited.add(depName);

    const depAbsDir = workspacePackages.get(depName);
    if (depAbsDir) {
      const relDir = toPosixRelative(root, depAbsDir);
      if (!relDir.startsWith("packages/")) continue;
      result.set(depName, relDir);

      const depPkgPath = join(depAbsDir, "package.json");
      if (!existsSync(depPkgPath)) continue;
      let depPkg;
      try {
        depPkg = JSON.parse(readFileSync(depPkgPath, "utf-8"));
      } catch {
        continue;
      }
      const nextDeps = includeDevDeps
        ? { ...depPkg.dependencies, ...depPkg.devDependencies }
        : depPkg.dependencies;
      for (const nextName of Object.keys(nextDeps ?? {})) {
        if (!visited.has(nextName)) queue.push(nextName);
      }
    } else if (depName.startsWith("@mbe/")) {
      const shortName = depName.replace("@mbe/", "");
      result.set(depName, `packages/${shortName}`);
    }
  }

  return result;
}

function extractCopiedPackageDirs(lines) {
  const dirs = new Set();
  for (const line of lines) {
    if (!/^COPY\s+/i.test(line)) continue;
    const tokens = line.split(/\s+/).slice(1);
    let idx = 0;
    while (idx < tokens.length && tokens[idx].startsWith("--")) idx += 1;
    const sources = tokens.slice(idx, -1);
    for (const src of sources) {
      const match = /(?:^|\/)(packages\/[^/\s]+)/.exec(src);
      if (match) dirs.add(match[1]);
    }
  }
  return dirs;
}

function hasRootPatches(root) {
  const rootPkgPath = join(root, "package.json");
  if (!existsSync(rootPkgPath)) return false;
  try {
    const rootPkg = JSON.parse(readFileSync(rootPkgPath, "utf-8"));
    return Object.keys(rootPkg.pnpm?.patchedDependencies ?? {}).length > 0;
  } catch {
    return false;
  }
}

function findMissingPatchCopies(lines) {
  const stages = [];
  let current = null;
  for (const line of lines) {
    if (/^FROM\s+/i.test(line)) {
      const alias = /\bAS\s+(\S+)/i.exec(line)?.[1];
      current = {
        name: alias ?? `stage ${stages.length + 1}`,
        hasInstall: false,
        hasPatchesCopy: false,
      };
      stages.push(current);
      continue;
    }
    if (!current) continue;
    if (/^RUN\s+.*\bpnpm install\b/i.test(line)) current.hasInstall = true;
    if (/^COPY\s+(?:--\S+\s+)*(?:\.\/)?patches(?:\s|\/|$)/i.test(line)) {
      current.hasPatchesCopy = true;
    }
  }
  return stages
    .filter((stage) => stage.hasInstall && !stage.hasPatchesCopy)
    .map(
      (stage) =>
        `patches/: missing COPY patches in ${stage.name} stage (root package.json declares pnpm.patchedDependencies)`
    );
}

/** Pure check for a single service — returns findings, never logs or exits. */
export function checkService(serviceName, root = DEFAULT_ROOT) {
  const serviceDir = join(root, "services", serviceName);
  const pkgPath = join(serviceDir, "package.json");
  const dockerfilePath = join(serviceDir, "Dockerfile");

  if (!existsSync(dockerfilePath)) {
    return { serviceName, errors: [], skipped: true };
  }

  const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
  const dockerfile = readFileSync(dockerfilePath, "utf-8");
  const lines = normalizeDockerfileLines(dockerfile);
  const normalized = lines.join("\n");

  const workspacePackages = resolveWorkspacePackages(root);
  const requiredClosure = collectWorkspaceClosure(pkg, workspacePackages, root, {
    includeDevDeps: false,
  });
  const allowedDirs = new Set(
    collectWorkspaceClosure(pkg, workspacePackages, root, {
      includeDevDeps: true,
    }).values()
  );

  const errors = [];

  for (const [depName, pkgDir] of requiredClosure) {
    if (IGNORED_PACKAGES.has(depName)) continue;
    const escapedDir = escapeRegExp(pkgDir);

    // Check that the package.json is COPYed (for pnpm install)
    const copyPkgPattern = new RegExp(
      `^COPY\\s+(?:--\\S+\\s+)*(?:\\.\\/)?${escapedDir}/package\\.json`,
      "m"
    );
    if (!copyPkgPattern.test(normalized)) {
      errors.push(`${depName}: missing COPY ${pkgDir}/package.json in builder stage`);
    }

    // Check that the source is COPYed (for building)
    const copySrcPattern = new RegExp(
      `^COPY\\s+(?:--\\S+\\s+)*(?:\\.\\/)?${escapedDir}(?:/src)?\\s+`,
      "m"
    );
    if (!copySrcPattern.test(normalized)) {
      errors.push(`${depName}: missing COPY ${pkgDir} in builder stage`);
    }
  }

  const copiedDirs = extractCopiedPackageDirs(lines);
  const unusedDirs = [...copiedDirs].filter((pkgDir) => !allowedDirs.has(pkgDir)).sort();
  for (const pkgDir of unusedDirs) {
    errors.push(
      `${pkgDir}: unused COPY in Dockerfile (not in ${serviceName}'s dependency closure)`
    );
  }

  if (hasRootPatches(root)) {
    errors.push(...findMissingPatchCopies(lines));
  }

  return { serviceName, errors, skipped: false };
}

/**
 * Pure aggregation across services — returns per-service results plus a
 * flattened findings list for the shared reporter.
 */
export function findDockerfileDepsFindings(root = DEFAULT_ROOT, services = DEFAULT_SERVICES) {
  const results = services.map((serviceName) => checkService(serviceName, root));
  const findings = results.flatMap((result) =>
    result.skipped ? [] : result.errors.map((error) => ({ service: result.serviceName, error }))
  );
  return { results, findings };
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-dockerfile-deps.js");

if (isMain) {
  console.log("Checking Dockerfile dependencies for all services...\n");

  const { results, findings } = findDockerfileDepsFindings();

  for (const result of results) {
    if (result.skipped) {
      console.log(`  ${result.serviceName}: skipped (no Dockerfile)`);
    } else if (result.errors.length === 0) {
      console.log(`  ${result.serviceName}: all workspace deps and patches in sync`);
    } else {
      console.log(`  ${result.serviceName}: Dockerfile dependency issues:`);
      for (const error of result.errors) {
        console.log(`    - ${error}`);
      }
    }
  }

  console.log("");

  const exitCode = runCheck({
    name: "Dockerfile dependency sync",
    findings,
    passMessage: "PASS: All workspace dependencies and patches are in sync across all Dockerfiles.",
    failMessage:
      "FAIL: Dockerfile dependency check found issues.\n" +
      "Add missing transitive COPY/build steps or patches/, and remove unused workspace COPY lines.\n" +
      "See services/users/Dockerfile for the expected pattern.",
  });
  process.exit(exitCode);
}
