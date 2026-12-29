import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_JSON_PATH = resolve(__dirname, "../package.json");

// ADR-077: nested `pnpm --filter ... build` calls inside package build scripts
// bypass Turbo's cache and race concurrent writes into dependency dist/ dirs.
// Turbo's `dependsOn: ["^build"]` builds @mbe/types -> @mbe/api-client -> app
// automatically as long as @mbe/api-client stays a declared workspace dep.
describe("rialto-web build script", () => {
  it("delegates dependency builds to Turbo instead of nesting pnpm --filter build", () => {
    const pkg = JSON.parse(readFileSync(PACKAGE_JSON_PATH, "utf8"));

    expect(pkg.scripts.build).toBe("tsc -b && vite build && vite build -c vite.mfe.config.ts");
    expect(pkg.scripts.build).not.toContain("pnpm --filter");
    expect(pkg.dependencies["@mbe/api-client"]).toBe("workspace:*");
  });
});
