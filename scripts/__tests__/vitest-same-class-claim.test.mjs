import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

/**
 * A `vitest.config.ts` comment that claims membership in the cold-`buildApp()`
 * isolation class ("Same class as services/reservations and tools/cli") is a
 * promise that the file adopts the same fix those packages use:
 * `partitionPureVitestFiles` (`packages/config/vitest/node.js`). A config that
 * carries the comment but never calls that function made the claim and never
 * kept it (mbe-hourly-fix: found on `services/users`, which only tuned
 * `maxWorkers`/`testTimeout` and stopped there).
 */
const CLASS_MARKER = "Same class as services/reservations and tools/cli";

function findConfigsClaimingTheClass(root) {
  const found = [];
  for (const base of ["packages", "services", "tools", "apps"]) {
    const baseDir = join(root, base);
    if (!existsSync(baseDir)) continue;
    for (const name of readdirSync(baseDir)) {
      const configPath = join(baseDir, name, "vitest.config.ts");
      if (!existsSync(configPath)) continue;
      if (readFileSync(configPath, "utf8").includes(CLASS_MARKER)) {
        found.push(`${base}/${name}`);
      }
    }
  }
  return found;
}

describe("a vitest.config.ts claiming the cold-buildApp() class keeps its promise", () => {
  const claimants = findConfigsClaimingTheClass(ROOT);

  it("finds at least one claimant (sanity: the marker text still exists)", () => {
    expect(claimants.length).toBeGreaterThan(0);
  });

  it.each(claimants)("%s uses partitionPureVitestFiles, not just tuning", (pkg) => {
    const src = readFileSync(join(ROOT, pkg, "vitest.config.ts"), "utf8");
    expect(src).toMatch(/partitionPureVitestFiles/);
  });
});
