/**
 * Vitest config used only by Stryker (stryker.config.mjs, #14617).
 *
 * Same as vitest.config.ts, minus src/seed-client.test.ts: that test spawns
 * `node --import tsx prisma/seed.ts`, and tsx does not resolve inside Stryker's
 * sandbox copy, so the initial dry run failed and no report was produced. It
 * tests prisma/seed.ts, which is not mutated.
 */
import { configDefaults, defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.ts";

export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    exclude: [...configDefaults.exclude, "src/seed-client.test.ts"],
  },
});
