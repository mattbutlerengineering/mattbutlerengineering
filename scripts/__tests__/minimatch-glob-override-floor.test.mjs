import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readWorkspaceConfig } from "./helpers/workspace-config.mjs";

const workspace = readWorkspaceConfig();

const root = new URL("../../", import.meta.url);
const lock = readFileSync(new URL("pnpm-lock.yaml", root), "utf8");

const lockedVersions = (name) =>
  [...lock.matchAll(new RegExp(`^ {2}${name}@(\\d+)\\.(\\d+)\\.(\\d+):`, "gm"))].map((m) => [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
  ]);

describe("minimatch / glob CVE override floors (#8122)", () => {
  it("floors the minimatch 10.x-11.x line at 11.0.10 (GHSA-g3hv-75wg-m249, GHSA-cf2h-pxjq-68xw, GHSA-3924-r96c-gp9w)", () => {
    expect(workspace.overrides["minimatch@>=10.0.0 <11.0.10"]).toBe("^11.0.10");
    expect(workspace.overrides["minimatch@>=10.0.0 <11.0.1"]).toBeUndefined();
    expect(workspace.overrides["minimatch@>=10.0.0 <10.2.3"]).toBeUndefined();
  });

  it("floors glob at 14.0.6, with no lower bound (GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g)", () => {
    expect(workspace.overrides["glob@<14.0.6"]).toBe("^14.0.6");
    expect(workspace.overrides["glob@>=9.0.0 <14.0.2"]).toBeUndefined();
  });

  it("resolves no minimatch 10.x, no minimatch 11.0.0-11.0.9, and no glob below 14.0.6 in the lockfile", () => {
    expect(lockedVersions("minimatch").filter(([maj]) => maj === 10)).toEqual([]);
    const vulnerable = lockedVersions("minimatch").filter(
      ([maj, min, pat]) => maj === 11 && min === 0 && pat < 10
    );
    expect(vulnerable).toEqual([]);
    const bad = lockedVersions("glob").filter(
      ([maj, min, pat]) => maj < 14 || (maj === 14 && min === 0 && pat < 6)
    );
    expect(bad).toEqual([]);
  });
});
