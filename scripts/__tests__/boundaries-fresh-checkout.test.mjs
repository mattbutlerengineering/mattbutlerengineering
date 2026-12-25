/**
 * Regression test for #13866: in a fresh checkout (`pnpm install
 * --frozen-lockfile`, no `pnpm build`), `pnpm repo-audit`'s `boundaries`
 * check failed with 640 `not-to-unresolvable` errors targeting
 * `@mattbutlerengineering/rialto` because its `exports` map only pointed at
 * gitignored `./dist/lib/...` and `./dist/manifest.json` outputs.
 *
 * This suite simulates zero `dist/` directories anywhere in the workspace and
 * verifies that depcruise's own `enhancedResolveOptions` resolves every
 * exported subpath of every workspace dependency to a real file outside `dist/`,
 * while still failing to resolve typos and non-existent subpaths.
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import depCruiserConfig from "../../.dependency-cruiser.cjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST_SEGMENT_RE = /(^|\/)dist(\/|$)/;

function createFreshCheckoutResolver() {
  const dcPkgJson = fs.realpathSync(
    path.join(ROOT, "node_modules/dependency-cruiser/package.json")
  );
  const dcRequire = createRequire(dcPkgJson);
  const enhancedResolve = dcRequire("enhanced-resolve");

  const interceptedMethods = new Set([
    "statSync",
    "lstatSync",
    "readFileSync",
    "readdirSync",
    "realpathSync",
  ]);
  const noDistFs = new Proxy(fs, {
    get(target, prop) {
      const value = target[prop];
      if (interceptedMethods.has(prop)) {
        return (...args) => {
          if (typeof args[0] === "string" && DIST_SEGMENT_RE.test(args[0])) {
            const err = new Error(`ENOENT: simulated missing dist path ${args[0]}`);
            err.code = "ENOENT";
            throw err;
          }
          return value.apply(target, args);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  return enhancedResolve.ResolverFactory.createResolver({
    ...depCruiserConfig.options.enhancedResolveOptions,
    fileSystem: new enhancedResolve.CachedInputFileSystem(noDistFs, 4000),
    useSyncFileSystemCalls: true,
  });
}

function listWorkspacePackages() {
  const workspaces = [];
  for (const base of ["apps", "services", "packages", "tools", "infrastructure", "plugins"]) {
    const baseDir = path.join(ROOT, base);
    if (!fs.existsSync(baseDir)) continue;
    for (const entry of fs.readdirSync(baseDir)) {
      const pkgPath = path.join(baseDir, entry, "package.json");
      if (!fs.existsSync(pkgPath)) continue;
      workspaces.push({
        dir: path.join(baseDir, entry),
        relDir: `${base}/${entry}`,
        json: JSON.parse(fs.readFileSync(pkgPath, "utf8")),
      });
    }
  }
  return workspaces;
}

describe("check:boundaries resolution in a fresh checkout (no dist/)", () => {
  const resolver = createFreshCheckoutResolver();

  it("activates the mbe-source condition ahead of built-output conditions", () => {
    const conditionNames = depCruiserConfig.options?.enhancedResolveOptions?.conditionNames;
    expect(conditionNames).toContain("mbe-source");
    expect(conditionNames.indexOf("mbe-source")).toBe(0);
  });

  it("resolves every exported subpath of every workspace dependency without dist/", () => {
    const workspaces = listWorkspacePackages();
    const byName = new Map(workspaces.map((ws) => [ws.json.name, ws]));
    const failures = [];
    let resolvedCount = 0;

    for (const ws of workspaces) {
      const deps = { ...ws.json.dependencies, ...ws.json.devDependencies };
      for (const [depName, version] of Object.entries(deps)) {
        if (typeof version !== "string" || !version.startsWith("workspace:")) continue;
        const target = byName.get(depName);
        if (!target?.json.exports) continue;

        for (const subpath of Object.keys(target.json.exports)) {
          if (subpath.includes("*")) continue;
          const specifier = subpath === "." ? depName : `${depName}${subpath.slice(1)}`;
          try {
            const resolved = resolver.resolveSync({}, ws.dir, specifier);
            const relResolved = path.relative(ROOT, resolved).split(path.sep).join("/");
            if (DIST_SEGMENT_RE.test(relResolved)) {
              failures.push(`${ws.relDir} -> ${specifier} resolved under dist/: ${relResolved}`);
            } else if (!fs.existsSync(resolved)) {
              failures.push(
                `${ws.relDir} -> ${specifier} resolved to missing file: ${relResolved}`
              );
            } else {
              resolvedCount += 1;
            }
          } catch (error) {
            const firstLine = error instanceof Error ? error.message.split("\n")[0] : String(error);
            failures.push(`${ws.relDir} -> ${specifier}: ${firstLine}`);
          }
        }
      }
    }

    expect(resolvedCount).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  });

  it("still fails to resolve invalid subpaths and missing relative imports", () => {
    const consumerDir = path.join(ROOT, "apps/gen/src");
    expect(() =>
      resolver.resolveSync({}, consumerDir, "@mattbutlerengineering/rialto/DoesNotExist")
    ).toThrow();
    expect(() => resolver.resolveSync({}, consumerDir, "./definitely-missing-module")).toThrow();
  });
});
