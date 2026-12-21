import { defineVitestConfig } from "@mbe/config/vitest/react";

export default defineVitestConfig({
  // Everything not named here runs under node with no setup file (#10158). A `.test.ts`
  // that needs the DOM fails there at once with "document is not defined": name it here.
  domInclude: ["src/**/*.test.tsx"],
  // jsdom setup was 27% of CI wall time; vmThreads builds jsdom once per worker while
  // keeping per-file isolation, matching rialto/hospitality/gen/rialto-web (#10009).
  // registry-events.test.tsx redefines `window.location` (`[LegacyUnforgeable]` in VM).
  domPool: "vmThreads",
  domPoolExclude: ["src/__tests__/registry-events.test.tsx"],
  nodeIsolate: false,
  coverage: {
    include: ["src/**/*.{ts,tsx}"],
    exclude: ["src/**/*.test.{ts,tsx}", "src/**/index.ts"],
    thresholds: {
      lines: 65,
      branches: 55,
      functions: 65,
      statements: 65,
    },
  },
  extend: {
    test: {
      maxWorkers: 6,
      css: false,
    },
  },
});
