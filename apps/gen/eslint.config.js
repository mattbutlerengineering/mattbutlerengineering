import reactConfig from "@mbe/config/eslint/react";

export default [
  ...reactConfig,
  {
    // Gen only: hospitality's voided chains call writers that handle their own rejection.
    files: ["src/**/*.{ts,tsx}"],
    rules: { "mbe-local/no-uncaught-then-finally": "error" },
  },
  {
    files: ["src/**/*.tsx"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "mbe-local/require-empty-state-anatomy": "error" },
  },
];
