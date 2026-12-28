/**
 * Vitest config used only by Stryker (stryker.agent.config.mjs, #12668).
 *
 * Stryker runs the whole suite once per mutant (`coverageAnalysis: "off"`), and
 * the full agent suite includes Fastify app cold starts and eval suites. The
 * mutated files are the deterministic form-fill and write-safety modules, so
 * only the unit tests that exercise them run here.
 *
 * The base config is a `projects` config (isolated + shared). A root-level
 * `test.include` next to `projects` is ignored, and Stryker's dry run then found
 * no tests (#14617). So this config is flat: it takes the isolated project's
 * settings (per-file isolation, full setup files, env) and swaps in the narrow
 * include list.
 */
import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.ts";

const { test: baseTest, ...vite } = baseConfig;
const isolatedProject = baseTest?.projects?.find(
  (project) => typeof project === "object" && project.test?.name === "isolated"
);
if (!isolatedProject || typeof isolatedProject !== "object") {
  throw new Error("vitest.config.ts has no `isolated` project to base the Stryker config on");
}
const { name: _name, ...isolatedTest } = isolatedProject.test ?? {};
const { projects: _projects, ...rootTest } = baseTest ?? {};

export default defineConfig({
  ...vite,
  test: {
    ...rootTest,
    ...isolatedTest,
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
