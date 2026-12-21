/**
 * Vitest config used only by Stryker (stryker.agent.config.mjs, #12668).
 *
 * Stryker runs the whole suite once per mutant (`coverageAnalysis: "off"`), and
 * the full agent suite includes Fastify app cold starts and eval suites. The
 * mutated files are the deterministic form-fill and write-safety modules, so
 * only the unit tests that exercise them run here.
 */
import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.ts";

export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    projects: undefined,
    include: [
      "src/routes/gen-form-fill-tools.test.ts",
      "src/routes/gen-form-fill-read-tools.test.ts",
      "src/routes/gen-agent-conversation-tools.test.ts",
      "src/routes/gen-write-outcome.test.ts",
      "src/routes/gen-undo-window.test.ts",
      "src/routes/gen-confirmed-runs.test.ts",
      "src/routes/gen-tool-support.test.ts",
    ],
  },
});
