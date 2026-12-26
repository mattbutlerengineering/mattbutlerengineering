/**
 * Fingerprint of what dependency-cruiser's module resolution depends on
 * outside the cruised source files: the lockfile (what is installed) and which
 * workspace packages have a built `dist/` (their `exports` point there).
 *
 * dependency-cruiser's own cache only tracks the cruised files, so without
 * this a result computed before `pnpm build` (every workspace import
 * "unresolvable") is replayed after it. CommonJS because
 * `.dependency-cruiser.cjs` requires it.
 */
const { createHash } = require("node:crypto");
const { existsSync, readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");

const WORKSPACE_GROUPS = ["apps", "services", "packages", "tools", "infrastructure", "plugins"];

function builtWorkspaceDirs(root) {
  const built = [];
  for (const group of WORKSPACE_GROUPS) {
    const groupDir = join(root, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(groupDir, entry.name, "dist"))) {
        built.push(`${group}/${entry.name}`);
      }
    }
  }
  return built.sort();
}

function resolutionFingerprint(root) {
  const hash = createHash("sha1");
  const lockfile = join(root, "pnpm-lock.yaml");
  if (existsSync(lockfile)) hash.update(readFileSync(lockfile));
  hash.update(builtWorkspaceDirs(root).join("\n"));
  return hash.digest("hex").slice(0, 12);
}

module.exports = { resolutionFingerprint };
