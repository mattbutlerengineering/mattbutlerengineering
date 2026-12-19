/**
 * Vitest config used only by Stryker (stryker.agent.config.mjs, #12668).
 *
 * Stryker runs the whole suite once per mutant (`coverageAnalysis: "off"`), so
 * only the tests for the mutated form-fill and write-outcome modules run here.
 */
import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.ts";

export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    include: [
      "src/routes/gen-form-fill-tools.test.ts",
      "src/routes/gen-form-fill.test.ts",
      "src/routes/gen-form-fill-read-tools.test.ts",
      "src/routes/gen-write-outcome.test.ts",
      "src/routes/gen-write-outcome.families.test.ts",
      "src/routes/gen-reservation-changes.test.ts",
    ],
  },
});
