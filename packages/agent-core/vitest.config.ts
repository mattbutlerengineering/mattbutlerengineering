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
      lines: 85,
      branches: 75,
      functions: 85,
      statements: 85,
    },
  },
  extend: {
    test: {
      // Workers spend ~65% of CI wall time in module import/transform/startup under
      // default 3 workers on 4-vCPU runners; oversubscribing to 6 matches
      // services/agent, services/reservations, and packages/service-bootstrap (#10009).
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
