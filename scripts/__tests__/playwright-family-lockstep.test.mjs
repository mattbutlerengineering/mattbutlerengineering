/**
 * The Playwright family must move as one (#11296). `@playwright/test` declared
 * under `dependencies` in any workspace makes Dependabot treat it as a
 * production dependency, so it matches neither `dev-deps` (development only)
 * nor `production-deps` (excludes `@playwright/*`) and gets its own PR, which
 * leaves two Playwright versions in the lockfile.
 */

import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const FAMILY = /^(playwright|playwright-core|@playwright\/test)$/;
const NON_DEV_SECTIONS = ["dependencies", "peerDependencies", "optionalDependencies"];

const manifests = execFileSync("git", ["ls-files", "package.json", "*/package.json"], {
  cwd: ROOT,
  encoding: "utf8",
})
  .split("\n")
  .filter(Boolean)
  .map((file) => ({ file, json: JSON.parse(readFileSync(resolve(ROOT, file), "utf8")) }));

const declarations = (sections) =>
  manifests.flatMap(({ file, json }) =>
    sections.flatMap((section) =>
      Object.entries(json[section] ?? {})
        .filter(([name]) => FAMILY.test(name))
        .map(([name, range]) => ({ file, section, name, range }))
    )
  );

describe("Playwright family lockstep (#11296)", () => {
  it("is declared only in devDependencies, so Dependabot groups it in dev-deps", () => {
    expect(declarations(NON_DEV_SECTIONS)).toEqual([]);
  });

  it("is declared with one version range across workspaces", () => {
    const ranges = declarations(["devDependencies", ...NON_DEV_SECTIONS]).map((d) => d.range);
    expect(ranges.length).toBeGreaterThan(0);
    expect([...new Set(ranges)]).toHaveLength(1);
  });

  it("resolves @playwright/test, playwright and playwright-core to one version", () => {
    const lock = loadYaml(readFileSync(resolve(ROOT, "pnpm-lock.yaml"), "utf8"));
    const resolved = Object.keys(lock.packages)
      .map((key) => [key.slice(0, key.lastIndexOf("@")), key.slice(key.lastIndexOf("@") + 1)])
      .filter(([name]) => FAMILY.test(name));

    expect(resolved.map(([name]) => name).sort()).toEqual([
      "@playwright/test",
      "playwright",
      "playwright-core",
    ]);
    expect([...new Set(resolved.map(([, version]) => version))]).toHaveLength(1);
  });
});
