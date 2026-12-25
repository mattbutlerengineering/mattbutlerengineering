import nodeConfig from "@mbe/config/eslint/node";

export default [
  ...nodeConfig,
  // tsconfig.json excludes tests from the `tsc` build, so the node preset's
  // `projectService` finds no project for them. tsconfig.test.json (what
  // `pnpm typecheck` uses) includes them. Same shape as
  // packages/agent-core/eslint.config.js, including `tsconfigRootDir`:
  // lint-staged runs eslint from the repo root.
  {
    files: ["**/src/**/*.test.ts", "**/src/**/__tests__/**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: ["./tsconfig.test.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
];
