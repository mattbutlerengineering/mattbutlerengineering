import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readWorkspaceConfig } from "./helpers/workspace-config.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const pkg = JSON.parse(read("package.json"));
const pinned = pkg.packageManager.replace(/^pnpm@/, "");

/** Every file that installs a specific pnpm by hand. */
const INSTALL_SITES = [
  "services/agent/Dockerfile",
  "services/reservations/Dockerfile",
  "services/users/Dockerfile",
  "infrastructure/docker/node.Dockerfile",
  "CONTRIBUTING.md",
  "AGENTS.md",
  ".cursorrules",
];

describe("pnpm 12 pins (#13985)", () => {
  it("pins an exact pnpm 12 and requires that major", () => {
    expect(pkg.packageManager).toMatch(/^pnpm@12\.\d+\.\d+$/);
    expect(pkg.engines.pnpm).toBe(">=12");
  });

  it.each(INSTALL_SITES)("%s installs the pinned version", (path) => {
    const versions = [...read(path).matchAll(/install -g pnpm@([\d.]+)/g)].map((m) => m[1]);
    expect(versions.length).toBeGreaterThan(0);
    expect(versions.filter((v) => v !== pinned)).toEqual([]);
  });
});

describe("pnpm settings live where pnpm 12 reads them (#13985)", () => {
  const workspace = readWorkspaceConfig();

  it("keeps no `pnpm` field in package.json, which pnpm 11+ ignores", () => {
    expect(pkg.pnpm).toBeUndefined();
  });

  it("keeps only registry and auth settings in .npmrc", () => {
    const ignored = read(".npmrc")
      .split("\n")
      .filter((line) => line.trim() && !/^\s*[#;]/.test(line))
      .filter((line) => !/^(\/\/|registry=|@[^:]+:registry=)/.test(line));
    expect(ignored).toEqual([]);
  });

  it("declares overrides, patches and ignored advisories in the workspace manifest", () => {
    expect(Object.keys(workspace.overrides).length).toBeGreaterThan(0);
    expect(Object.keys(workspace.patchedDependencies).length).toBeGreaterThan(0);
    // audit.ignore itself can be empty — scripts/check-stale-audit-ignores.mjs
    // keeps every entry live, so there's nothing to ignore between the times
    // a real unpatchable advisory lands here.
    expect(Array.isArray(workspace.audit.ignore)).toBe(true);
    expect(workspace.auditConfig).toBeUndefined();
  });

  it("decides every dependency build script explicitly", () => {
    expect(workspace.allowBuilds).toEqual({
      "@prisma/engines": true,
      esbuild: true,
      "msgpackr-extract": false,
      prisma: true,
    });
    expect(workspace.dangerouslyAllowAllBuilds).toBeUndefined();
  });

  it("never installs on its own before `pnpm run` / `pnpm exec`", () => {
    expect(workspace.verifyDepsBeforeRun).toBe(false);
  });

  // pnpm 10 stopped hoisting these to the root by default. prettier is only a
  // dependency of @mbe/config, so the root `prettier` binary exists through this.
  it("still hoists eslint and prettier packages to the root", () => {
    expect(workspace.publicHoistPattern).toEqual(["*eslint*", "*prettier*"]);
  });

  it("keeps pnpm-lock.yaml a single YAML document, so scanners see every dependency", () => {
    expect(read("pnpm-lock.yaml")).not.toMatch(/^---/m);
  });
});
