/**
 * Vitest config used only by Stryker (stryker.config.mjs, #14617).
 *
 * Same as vitest.config.ts, minus src/seed-client.test.ts: that test spawns
 * `node --import tsx prisma/seed.ts`, and tsx does not resolve inside Stryker's
 * sandbox copy, so the initial dry run failed and no report was produced. It
 * tests prisma/seed.ts, which is not mutated.
 *
 * The base config is a `projects` config (isolated + shared, mbe-hourly-fix).
 * A root-level `test.include` next to `projects` is ignored, and Stryker's dry
 * run then finds no tests (#14617, same failure mode services/agent's and
 * services/reservations' Stryker configs already document). So this config is
 * flat: it takes the isolated project's settings (per-file isolation, full
 * setup files, env) and runs the whole suite under them, as before the split.
 */
import { configDefaults, defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.ts";

const { test: baseTest, ...vite } = baseConfig;
const isolatedProject = baseTest?.projects?.find(
  (project) => typeof project === "object" && project.test?.name === "isolated"
);
if (!isolatedProject || typeof isolatedProject !== "object") {
  throw new Error("vitest.config.ts has no `isolated` project to base the Stryker config on");
}
const { name: _name, include: _include, ...isolatedTest } = isolatedProject.test ?? {};
const { projects: _projects, ...rootTest } = baseTest ?? {};

export default defineConfig({
  ...vite,
  test: {
    ...rootTest,
    ...isolatedTest,
    include: ["src/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "src/seed-client.test.ts"],
  },
});
