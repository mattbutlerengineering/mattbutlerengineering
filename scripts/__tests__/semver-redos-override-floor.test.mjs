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

describe("semver ReDoS override floors (GHSA-rfgr-cjwv-66j6)", () => {
  it("floors the semver 6.x line at 6.3.2", () => {
    expect(workspace.overrides["semver@>=6.0.0 <6.3.2"]).toBe("^6.3.2");
  });

  it("floors the semver 7.x line at 7.8.6", () => {
    expect(workspace.overrides["semver@>=7.0.0 <7.8.6"]).toBe("^7.8.6");
  });

  it("resolves no semver 6.x below 6.3.2 and no semver 7.x below 7.8.6 in the lockfile", () => {
    const bad6x = lockedVersions("semver").filter(
      ([maj, min, pat]) => maj === 6 && (min < 3 || (min === 3 && pat < 2))
    );
    expect(bad6x).toEqual([]);
    const bad7x = lockedVersions("semver").filter(
      ([maj, min, pat]) => maj === 7 && (min < 8 || (min === 8 && pat < 6))
    );
    expect(bad7x).toEqual([]);
  });
});
