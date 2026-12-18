/**
 * #12680: a skill or workflow that installs a package name nobody owns hands
 * the install to whoever registers it first ("rotsquatting"). The check pulls
 * npm package names out of install commands and asks the registry.
 */
import { describe, it, expect } from "vitest";
import { extractNpmPackages, findMissingPackages } from "../check-package-references.mjs";

describe("extractNpmPackages", () => {
  it("reads npx, pnpm dlx and npm install targets and strips versions", () => {
    const text = [
      "npx wrangler@4.171.0 deploy --config a.toml",
      "pnpm dlx wrangler@latest deploy",
      "npm install -g prisma@6",
      "npx @lhci/cli collect --url=x",
    ].join("\n");
    expect(extractNpmPackages(text)).toEqual(["wrangler", "prisma", "@lhci/cli"]);
  });

  it("skips flags, paths, variables and bare `npm install`", () => {
    const text = [
      "npx --yes eslint --fix file.ts",
      "npm install",
      "npx ./local-bin run",
      "npx $TOOL run",
    ].join("\n");
    expect(extractNpmPackages(text)).toEqual(["eslint"]);
  });

  it("reads a quoted package name and a scoped name with a version", () => {
    expect(extractNpmPackages(`npx "ghost-pkg" run\nnpx '@scope/tool@1.2' run`)).toEqual([
      "ghost-pkg",
      "@scope/tool",
    ]);
  });

  it("returns each name once", () => {
    expect(extractNpmPackages("npx vitest run\nnpx vitest run a.ts")).toEqual(["vitest"]);
  });
});

describe("findMissingPackages", () => {
  it("returns names the registry answers 404 for", async () => {
    const lookup = async (name) => (name === "ghost-pkg" ? 404 : 200);
    expect(await findMissingPackages(["vitest", "ghost-pkg"], lookup)).toEqual({
      missing: ["ghost-pkg"],
      unknown: [],
    });
  });

  it("reports other statuses as unknown, not missing", async () => {
    const lookup = async () => 503;
    expect(await findMissingPackages(["vitest"], lookup)).toEqual({
      missing: [],
      unknown: ["vitest"],
    });
  });
});
