import { resolve } from "path";
import { defineVitestConfig } from "@mbe/config/vitest/react";

export default defineVitestConfig({
  include: ["src/**/*.test.{ts,tsx}", "e2e/fixtures/**/*.test.ts"],
  // Everything not named here runs under node with no setup file (#10158). A `.test.ts`
  // that needs the DOM fails there at once with "document is not defined": name it here.
  domInclude: ["src/**/*.test.tsx", "src/**/use*.test.ts", "src/utils/downloadJson.test.ts"],
  // jsdom costs ~0.21s per test file to build; vmThreads builds it once per worker and
  // keeps per-file isolation (#10009). Every test in this project passes under it.
  domPool: "vmThreads",
  coverage: {
    include: ["src/**/*.ts", "src/**/*.tsx"],
    exclude: ["src/**/*.test.{ts,tsx}", "src/main.tsx"],
    thresholds: {
      lines: 70,
      branches: 55,
      functions: 70,
      statements: 70,
    },
  },
  extend: {
    resolve: {
      alias: {
        "@": resolve(__dirname, "./src"),
      },
    },
    css: {
      modules: {
        localsConvention: "camelCase",
      },
    },
    test: {
      css: {
        modules: {
          classNameStrategy: "non-scoped",
        },
      },
    },
  },
});
