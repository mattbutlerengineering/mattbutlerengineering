import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineVitestConfig, partitionPureVitestFiles } from "@mbe/config/vitest/node";

const ROOT_DIR = dirname(fileURLToPath(import.meta.url));
const { shared: sharedFiles, isolated: isolatedFiles } = partitionPureVitestFiles(ROOT_DIR, [
  "src",
]);

const base = defineVitestConfig({
  include: ["src/**/*.test.ts"],
  coverage: {
    include: ["src/**/*.ts"],
    exclude: ["src/**/*.test.ts", "src/index.ts"],
    thresholds: {
      lines: 10,
      branches: 5,
      functions: 10,
      statements: 10,
    },
  },
  extend: {
    test: {
      // check-model's directive-mode action can exceed the 5s vitest default
      // under CI's ~40-task concurrent monorepo run (flaked on Node 22, main
      // run 30716101816, ec35b2cf — same class as reservations' buildApp()
      // cold-start timeout, see services/reservations/vitest.config.ts).
      testTimeout: 15000,
      maxWorkers: 6,
    },
  },
});

const { test: baseTest, ...vite } = base;
const { coverage, reporters, outputFile, include: _include, ...projectBase } = baseTest ?? {};

export default {
  ...vite,
  test: {
    ...projectBase,
    coverage,
    reporters,
    outputFile,
    maxWorkers: 6,
    projects: [
      {
        ...vite,
        extends: false,
        test: {
          ...projectBase,
          name: "isolated",
          isolate: true,
          include: isolatedFiles,
        },
      },
      {
        ...vite,
        extends: false,
        test: {
          ...projectBase,
          name: "shared",
          isolate: false,
          include: sharedFiles,
        },
      },
    ],
  },
};
